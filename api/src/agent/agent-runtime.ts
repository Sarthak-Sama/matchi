import type { ComputeAnchorTimes, CreateEngine, TransitGraphs } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { createComputeAnchorTimes } from "./anchor-times.js";
import type { FeatureStore } from "./feature-store.js";
import { loadFeatureStore, loadLatestRelease } from "./feature-store.js";
import type { SessionStore } from "./session.js";
import { PgSessionStore } from "./session-store-pg.js";
import type { ComputeRouteFacts } from "./transit-facts.js";
import { createComputeRouteFacts } from "./transit-facts.js";

export interface AgentRuntime {
  features: FeatureStore;
  sessions: SessionStore;
  computeAnchorTimes: ComputeAnchorTimes;
  computeRouteFacts: ComputeRouteFacts;
}

const RELEASE_CHECK_MS = 60_000;

export interface RuntimeOptions {
  log?: { info(obj: object, msg: string): void };
  /** Time spent loading the rail graph before the app was built, reported with the cold start. */
  graphMs?: number;
  now?: () => number;
}

/**
 * The feature store (a few queries) is loaded on the first agent request and
 * memoised; a failed load is retried next request. Once a minute at most, a
 * request also checks whether a newer data release is recorded and, if so,
 * loads a fresh runtime, so no warm engine outlives its data. A failed check
 * or reload keeps the runtime in use.
 */
export function createAgentRuntimeGetter(
  deps: { pool: DbPool; graphs: TransitGraphs },
  createEngine: CreateEngine,
  options: RuntimeOptions = {},
): () => Promise<AgentRuntime> {
  const now = options.now ?? Date.now;
  let runtime: Promise<AgentRuntime> | null = null;
  let checkedAt = 0;
  const reported = new Set<string>();

  // A log line and an agent_events row, each kind once per process.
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
    // The first anchor computation of the process also loads the locality samples.
    const computeAnchors = createComputeAnchorTimes(deps);
    const computeAnchorTimes: ComputeAnchorTimes = async (anchors, areas) => {
      const computeStarted = Date.now();
      const result = await computeAnchors(anchors, areas);
      reportColdStartOnce("anchor_times", { first_anchor_times_ms: Date.now() - computeStarted });
      return result;
    };
    return {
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

  // A rejected runtime is dropped, so the next request tries again.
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
