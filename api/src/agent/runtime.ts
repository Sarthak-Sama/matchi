import type { ComputeAnchorTimes, CreateEngine } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import type { TransitGraphs } from "../domain/transit/graph.js";
import { createComputeAnchorTimes } from "./anchor-times.js";
import type { FeatureStore } from "./feature-store.js";
import { loadFeatureStore, loadLatestRelease } from "./feature-store.js";
import { PgSessionStore } from "./session.js";
import type { SessionStore } from "./session.js";
import type { ComputeRouteFacts } from "./transit-facts.js";
import { createComputeRouteFacts } from "./transit-facts.js";

/** Everything the agent routes share. Built once, on first use. */
export interface AgentRuntime {
  features: FeatureStore;
  sessions: SessionStore;
  computeAnchorTimes: ComputeAnchorTimes;
  computeRouteFacts: ComputeRouteFacts;
}

/** The release is checked at most this often per process. */
export const RELEASE_CHECK_MS = 60_000;

export interface RuntimeOptions {
  log?: { info(obj: object, msg: string): void };
  graphMs?: number | undefined;
  now?: () => number;
}

function timeFirstCall<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  onFirst: (ms: number) => void,
) {
  let reported = false;
  return async (...args: A): Promise<R> => {
    const started = Date.now();
    const result = await fn(...args);
    if (!reported) {
      reported = true;
      onFirst(Date.now() - started);
    }
    return result;
  };
}

/**
 * buildApp is synchronous, so the feature store is loaded on the first agent request and memoised;
 * a failed load is retried on the next request. Once a minute at most, a request also checks for a
 * newer data release and, if there is one, loads a fresh runtime so no warm engine outlives its
 * data. A failed check or reload keeps the runtime in use.
 */
export function createAgentRuntimeGetter(
  deps: { pool: DbPool; graphs: TransitGraphs },
  createEngine: CreateEngine,
  options: RuntimeOptions = {},
): () => Promise<AgentRuntime> {
  const now = options.now ?? Date.now;
  let runtime: Promise<AgentRuntime> | null = null;
  let checkedAt = 0;
  let coldStartReported = false;
  let anchorTimesReported = false;

  const reportColdStart = (payload: Record<string, unknown>): void => {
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
    if (!coldStartReported) {
      coldStartReported = true;
      reportColdStart({
        graph_ms: options.graphMs ?? null,
        features_ms: Date.now() - started,
        areas: features.areas.length,
      });
    }
    // The first anchor computation also loads the locality samples, which is most of its time.
    const computeAnchorTimes = timeFirstCall(createComputeAnchorTimes(deps), (ms) => {
      if (anchorTimesReported) return;
      anchorTimesReported = true;
      reportColdStart({ first_anchor_times_ms: ms });
    });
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
