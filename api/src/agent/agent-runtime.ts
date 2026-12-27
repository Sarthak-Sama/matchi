import type { ComputeAnchorTimes, CreateEngine, TransitGraphs } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import type { HomesService } from "../homes/service.js";
import { createComputeAnchorTimes } from "./anchor-times.js";
import type { FeatureStore } from "./feature-store.js";
import type { Memories } from "./memories.js";
import { loadFeatureStore, loadLatestRelease } from "./feature-store.js";
import type { SessionStore } from "./session.js";
import { PgSessionStore } from "./session-store-pg.js";
import { createComputeRouteFacts } from "./route-facts.js";
import type { ComputeRouteFacts } from "./route-facts.js";

export interface AgentRuntime {
  features: FeatureStore;
  sessions: SessionStore;
  computeAnchorTimes: ComputeAnchorTimes;
  computeRouteFacts: ComputeRouteFacts;
  // Missing while home search is off.
  homes?: HomesService;
  // Missing while accounts are off.
  memories?: Memories;
}

const RELEASE_CHECK_MS = 60_000;

export interface RuntimeOptions {
  log?: { info(obj: object, msg: string): void };
  graphMs?: number;
  now?: () => number;
  // Homes point into this list of areas, so they are made again with each release.
  createHomes?: (features: FeatureStore) => HomesService;
  memories?: Memories;
}

export function createAgentRuntimeGetter(
  deps: { pool: DbPool; graphs: TransitGraphs },
  createEngine: CreateEngine,
  options: RuntimeOptions = {},
): () => Promise<AgentRuntime> {
  const now = options.now ?? Date.now;
  let runtime: Promise<AgentRuntime> | null = null;
  let checkedAt = 0;
  const reported = new Set<string>();

  const reportColdStartOnce = (kind: string, payload: Record<string, unknown>): void => {
    if (reported.has(kind)) return;
    reported.add(kind);
    options.log?.info(payload, "agent.cold_start");
    void deps.pool
      .query(`INSERT INTO public.agent_events (kind, payload) VALUES ('cold_start', $1::jsonb)`, [
        JSON.stringify(payload),
      ])
      .catch(() => undefined);
  };

  const load = async (): Promise<AgentRuntime> => {
    const started = Date.now();
    const features = await loadFeatureStore(deps.pool);
    reportColdStartOnce("features", {
      graph_ms: options.graphMs ?? null,
      features_ms: Date.now() - started,
      areas: features.areas.length,
    });
    const computeAnchors = createComputeAnchorTimes(deps);
    const computeAnchorTimes: ComputeAnchorTimes = async (anchors, areas) => {
      const computeStarted = Date.now();
      const result = await computeAnchors(anchors, areas);
      reportColdStartOnce("anchor_times", { first_anchor_times_ms: Date.now() - computeStarted });
      return result;
    };
    const homes = options.createHomes?.(features);
    homes?.warm();
    return {
      ...(homes === undefined ? {} : { homes }),
      ...(options.memories && { memories: options.memories }),
      features,
      sessions: new PgSessionStore(deps.pool, createEngine, features, { computeAnchorTimes }),
      computeAnchorTimes,
      computeRouteFacts: createComputeRouteFacts(deps),
    };
  };

  const reloadIfReleaseMoved = async (current: Promise<AgentRuntime>): Promise<AgentRuntime> => {
    const active = await current;
    try {
      const latest = await loadLatestRelease(deps.pool);
      return latest === active.features.release ? active : await load();
    } catch {
      return active;
    }
  };

  const track = (next: Promise<AgentRuntime>): Promise<AgentRuntime> => {
    runtime = next;
    next.catch(() => {
      if (runtime === next) runtime = null;
    });
    return next;
  };

  return () => {
    if (runtime === null) {
      checkedAt = now();
      return track(load());
    }
    if (now() - checkedAt >= RELEASE_CHECK_MS) {
      checkedAt = now();
      return track(reloadIfReleaseMoved(runtime));
    }
    return runtime;
  };
}
