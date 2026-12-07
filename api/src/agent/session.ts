import { randomUUID } from "node:crypto";

import { SESSION_TTL_DAYS, SessionStateSchema } from "@tokyo/shared";
import type { AnchorTimes, ComputeAnchorTimes, CreateEngine, Engine, SessionState } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import type { TransitGraphs } from "../domain/transit/graph.js";
import { createComputeAnchorTimes } from "./anchor-times.js";
import type { ComputeRouteFacts } from "./transit-facts.js";
import { createComputeRouteFacts } from "./transit-facts.js";
import type { FeatureStore } from "./feature-store.js";
import { loadFeatureStore, loadLatestRelease } from "./feature-store.js";

export interface AgentSession {
  id: string;
  seed: number;
  engine: Engine;
  anchorTimes: AnchorTimes;
  /** `turnId` is on a user turn the client tagged, so a repeat of it can replay the reply. */
  turns: { role: "user" | "assistant"; content: string; turnId?: string }[];
  /** Prompt and completion tokens all its turns have used; the loop ends a session that reaches its cap. */
  tokensUsed: number;
  /** The stored version this session was read at; `save` only succeeds if it is still current. */
  version?: number;
}

/** Another writer saved the session since it was read. */
export class SessionConflictError extends Error {
  constructor(id: string) {
    super(`Session "${id}" changed since it was read`);
    this.name = "SessionConflictError";
  }
}

/**
 * Shape of the stored session (agent_sessions.schema_version). Raise it only
 * when a stored row could no longer be read or would mean something else.
 * Additive changes do not count: round 3 added evidence types and engine
 * parameters, which old rows parse under, so it stays 1. A new prior only
 * changes what a replayed session recommends, which is accepted.
 */
export const SESSION_SCHEMA_VERSION = 1;

/** The stored session was written in a shape this API does not read; the client starts over from its brief (HTTP 410). */
export class SessionOutdatedError extends Error {
  readonly reset = "schema";
  constructor(id: string) {
    super(`Session "${id}" was saved by an older version and can no longer be opened`);
    this.name = "SessionOutdatedError";
  }
}

/** Sessions kept warm per process. */
export const SESSION_CACHE_SIZE = 64;

export interface SessionStoreOptions {
  makeSeed?: () => number;
  makeId?: () => string;
  /** Rebuilds anchor travel times when the stored ones belong to other data (H14). Without it stored times are used as they are. */
  computeAnchorTimes?: ComputeAnchorTimes;
}

/**
 * Where agent sessions live between requests. Callers must `save` after any
 * change to the engine, anchorTimes or turns: with the database store, `get`
 * returns a fresh object rebuilt from the row, so unsaved changes are lost
 * when the request ends.
 *
 * A request that changes a session holds its lease: `acquire` before `get`,
 * `release` when done. `save` throws SessionConflictError if the version moved.
 */
/** A held lease. `token` identifies the holder; it is the lease's expiry, which each acquire sets anew. */
export interface Lease {
  version: number;
  token: string;
}

export interface SessionStore {
  create(): Promise<AgentSession>;
  get(id: string): Promise<AgentSession | undefined>;
  /** The lease, or null when the session is leased by someone else or does not exist. */
  acquire(id: string, ttlMs: number): Promise<Lease | null>;
  /** Frees the lease only if it is still this holder's: an expired holder must not free its successor's. */
  release(id: string, lease: Lease): Promise<void>;
  save(session: AgentSession): Promise<void>;
}

/**
 * Stored turns are capped at 40 exchanges (user + assistant), which is
 * MAX_TURNS_PER_SESSION in loop.ts. Capping lower would hide old user turns
 * from the loop's per-session turn limit and so disable it.
 */
export const MAX_STORED_TURNS = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const randomSeed = (): number => Math.floor(Math.random() * 2 ** 31);

type Features = Pick<FeatureStore, "areas" | "params"> & Partial<Pick<FeatureStore, "release">>;

/**
 * Process-local sessions, for tests and local tooling. `get` returns the same
 * object `create` returned (identity semantics), so mutations are visible
 * without `save`; `save` only counts calls. Use PgSessionStore anywhere more
 * than one process serves requests.
 */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, AgentSession>();
  private readonly leases = new Map<string, number>();
  private readonly makeSeed: () => number;
  private readonly makeId: () => string;
  /** Number of save calls, so tests can assert that routes persist. */
  saves = 0;

  constructor(
    private readonly createEngine: CreateEngine,
    private readonly features: Features,
    options: SessionStoreOptions = {},
  ) {
    this.makeSeed = options.makeSeed ?? randomSeed;
    this.makeId = options.makeId ?? randomUUID;
  }

  create(): Promise<AgentSession> {
    const seed = this.makeSeed();
    const session: AgentSession = {
      id: this.makeId(),
      seed,
      engine: this.createEngine(this.features.areas, this.features.params, seed),
      anchorTimes: {},
      turns: [],
      tokensUsed: 0,
      version: 0,
    };
    this.sessions.set(session.id, session);
    return Promise.resolve(session);
  }

  get(id: string): Promise<AgentSession | undefined> {
    return Promise.resolve(this.sessions.get(id));
  }

  acquire(id: string, ttlMs: number): Promise<Lease | null> {
    const session = this.sessions.get(id);
    if (session === undefined || (this.leases.get(id) ?? 0) > Date.now()) return Promise.resolve(null);
    const expiry = Math.max(Date.now() + ttlMs, (this.leases.get(id) ?? 0) + 1);
    this.leases.set(id, expiry);
    return Promise.resolve({ version: session.version ?? 0, token: String(expiry) });
  }

  release(id: string, lease: Lease): Promise<void> {
    if (String(this.leases.get(id)) === lease.token) this.leases.delete(id);
    return Promise.resolve();
  }

  save(session: AgentSession): Promise<void> {
    this.saves++;
    session.version = (session.version ?? 0) + 1;
    this.sessions.set(session.id, session);
    return Promise.resolve();
  }
}

/** JSON has no NaN: unreachable minutes are stored as null and read back as NaN. */
function encodeAnchorTimes(times: AnchorTimes): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  for (const [id, v] of Object.entries(times)) out[id] = Array.from(v, (x) => (Number.isFinite(x) ? x : null));
  return out;
}

function decodeAnchorTimes(raw: unknown): AnchorTimes {
  const out: AnchorTimes = {};
  if (raw === null || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) out[id] = Float64Array.from(v, (x) => (typeof x === "number" ? x : Number.NaN));
  }
  return out;
}

function decodeTurns(raw: unknown): AgentSession["turns"] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (t): t is AgentSession["turns"][number] =>
      t !== null &&
      typeof t === "object" &&
      ((t as { role?: unknown }).role === "user" || (t as { role?: unknown }).role === "assistant") &&
      typeof (t as { content?: unknown }).content === "string",
  );
}

interface SessionRow {
  state: unknown;
  anchor_times: unknown;
  turns: unknown;
  version: number;
  schema_version: number;
  data_release: string | null;
  /** bigint: node-postgres returns it as a string. */
  tokens_used: string;
}

interface CacheEntry {
  version: number;
  session: AgentSession;
  /** The engine's snapshot when cached: a different one means someone changed the engine without saving. */
  fingerprint: string;
}

const fingerprint = (engine: Engine): string => JSON.stringify(engine.snapshot());

const cloneAnchorTimes = (times: AnchorTimes): AnchorTimes =>
  Object.fromEntries(Object.entries(times).map(([id, v]) => [id, Float64Array.from(v)]));

/** Least recently used first out; a Map keeps insertion order, so a touched key moves to the end. */
class SessionCache {
  private readonly entries = new Map<string, CacheEntry>();

  get(id: string): CacheEntry | undefined {
    const entry = this.entries.get(id);
    if (entry !== undefined) {
      this.entries.delete(id);
      this.entries.set(id, entry);
    }
    return entry;
  }

  /** Keeps its own copy of what a caller may edit; the engine is shared on purpose, that is the saving. */
  set(session: AgentSession): void {
    const copy: AgentSession = {
      ...session,
      anchorTimes: cloneAnchorTimes(session.anchorTimes),
      turns: session.turns.map((t) => ({ ...t })),
    };
    this.entries.delete(session.id);
    this.entries.set(session.id, { version: session.version ?? 0, session: copy, fingerprint: fingerprint(session.engine) });
    if (this.entries.size > SESSION_CACHE_SIZE) this.entries.delete(this.entries.keys().next().value as string);
  }

  delete(id: string): void {
    this.entries.delete(id);
  }
}

/**
 * Deletes the session, its consented outcome and its events in one statement,
 * so a failure cannot leave the outcome behind. Nothing is deleted while a turn
 * holds the session's lease: its final save and event would land after the delete.
 */
export async function deleteSessionData(pool: DbPool, id: string): Promise<"deleted" | "busy"> {
  const result = (await pool.query(
    `WITH busy AS (SELECT 1 FROM public.agent_sessions WHERE id = $1 AND lease_until >= now()),
          s AS (DELETE FROM public.agent_sessions WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          o AS (DELETE FROM public.session_outcomes WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          e AS (DELETE FROM public.agent_events WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy))
     SELECT EXISTS (SELECT 1 FROM busy) AS busy`,
    [id],
  )) as { rows: { busy: boolean }[] };
  return result.rows[0]?.busy === true ? "busy" : "deleted";
}

/**
 * Deletes sessions untouched for the TTL and returns how many. Outcomes and
 * events stay: a consented outcome outlives its session by design, and events
 * carry no chat text.
 */
export async function deleteExpiredSessions(pool: DbPool): Promise<number> {
  const result = (await pool.query(
    `WITH d AS (DELETE FROM public.agent_sessions WHERE updated_at < now() - make_interval(days => $1::int) RETURNING 1)
     SELECT count(*)::int AS deleted FROM d`,
    [SESSION_TTL_DAYS],
  )) as { rows: { deleted: number }[] };
  return result.rows[0]?.deleted ?? 0;
}

/**
 * Sessions in public.agent_sessions, so a chat survives across serverless
 * instances. A `get` whose row is at the version this process last saw or
 * loaded returns that session with its warm engine; otherwise it builds an
 * engine from the stored seed and replays the stored state. `save` writes the
 * engine snapshot back. The lease keeps concurrent requests off one session;
 * the version check catches a lease that expired mid-request.
 */
export class PgSessionStore implements SessionStore {
  private readonly makeSeed: () => number;
  private readonly makeId: () => string;
  private readonly computeAnchorTimes: ComputeAnchorTimes | undefined;
  private readonly cache = new SessionCache();

  constructor(
    private readonly pool: DbPool,
    private readonly createEngine: CreateEngine,
    private readonly features: Features,
    options: SessionStoreOptions = {},
  ) {
    this.makeSeed = options.makeSeed ?? randomSeed;
    this.makeId = options.makeId ?? randomUUID;
    this.computeAnchorTimes = options.computeAnchorTimes;
  }

  async create(): Promise<AgentSession> {
    const seed = this.makeSeed();
    const session: AgentSession = {
      id: this.makeId(),
      seed,
      engine: this.createEngine(this.features.areas, this.features.params, seed),
      anchorTimes: {},
      turns: [],
      tokensUsed: 0,
      version: 0,
    };
    await this.pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version, data_release)
       VALUES ($1::uuid, $2::jsonb, '{}'::jsonb, '[]'::jsonb, $3::int, $4)`,
      [session.id, JSON.stringify(session.engine.snapshot()), SESSION_SCHEMA_VERSION, this.features.release ?? null],
    );
    try {
      await deleteExpiredSessions(this.pool);
    } catch {
      // Cleanup is opportunistic; the next create tries again.
    }
    return session;
  }

  /** Throws SessionOutdatedError for a row written in a shape this API cannot read. */
  async get(id: string): Promise<AgentSession | undefined> {
    if (!UUID.test(id)) return undefined;
    const result = (await this.pool.query(
      `SELECT state, anchor_times, turns, version, schema_version, data_release, tokens_used
       FROM public.agent_sessions WHERE id = $1::uuid`,
      [id],
    )) as { rows: SessionRow[] };
    const row = result.rows[0];
    if (row === undefined) {
      this.cache.delete(id);
      return undefined;
    }
    const state = SessionStateSchema.safeParse(row.state);
    if (row.schema_version !== SESSION_SCHEMA_VERSION || !state.success) throw new SessionOutdatedError(id);

    const cached = this.cache.get(id);
    if (cached !== undefined && cached.version === row.version && cached.fingerprint === fingerprint(cached.session.engine)) {
      return {
        ...cached.session,
        anchorTimes: cloneAnchorTimes(cached.session.anchorTimes),
        turns: cached.session.turns.map((t) => ({ ...t })),
      };
    }

    // A fresh engine, never the cached one restored in place: a request in flight may still be using that.
    const anchorTimes = await this.anchorTimesFor(state.data, decodeAnchorTimes(row.anchor_times), row.data_release);
    const engine = this.createEngine(this.features.areas, this.features.params, state.data.seed);
    engine.restore(state.data, anchorTimes);
    const session: AgentSession = {
      id,
      seed: state.data.seed,
      engine,
      anchorTimes,
      turns: decodeTurns(row.turns),
      tokensUsed: Number(row.tokens_used),
      version: row.version,
    };
    this.cache.set(session);
    return session;
  }

  /** The stored travel times, or fresh ones when they were made for other data: a new release, or vectors that no longer line up with the areas. */
  private async anchorTimesFor(state: SessionState, stored: AnchorTimes, savedRelease: string | null): Promise<AnchorTimes> {
    const { areas, release } = this.features;
    const stale = savedRelease !== (release ?? null) || Object.values(stored).some((v) => v.length !== areas.length);
    if (!stale || this.computeAnchorTimes === undefined || state.profile.anchors.length === 0) return stored;
    try {
      return (await this.computeAnchorTimes(state.profile.anchors, areas)).times;
    } catch {
      // The engine then ignores anchors it has no times for; the next save tries again.
      return stored;
    }
  }

  async acquire(id: string, ttlMs: number): Promise<Lease | null> {
    if (!UUID.test(id)) return null;
    // clock_timestamp() rather than now(): two acquires in one transaction would share now().
    const result = (await this.pool.query(
      `UPDATE public.agent_sessions
       SET lease_until = clock_timestamp() + $2::int * interval '1 millisecond'
       WHERE id = $1::uuid AND (lease_until IS NULL OR lease_until < now())
       RETURNING version, lease_until::text AS token`,
      [id, ttlMs],
    )) as { rows: { version: number; token: string }[] };
    const row = result.rows[0];
    return row === undefined ? null : { version: row.version, token: row.token };
  }

  async release(id: string, lease: Lease): Promise<void> {
    if (!UUID.test(id)) return;
    await this.pool.query(
      `UPDATE public.agent_sessions SET lease_until = NULL WHERE id = $1::uuid AND lease_until::text = $2`,
      [id, lease.token],
    );
  }

  async save(session: AgentSession): Promise<void> {
    const version = session.version ?? 0;
    const turns = session.turns.slice(-MAX_STORED_TURNS);
    let result: { rowCount: number | null };
    try {
      result = (await this.pool.query(
        `UPDATE public.agent_sessions
         SET state = $2::jsonb, anchor_times = $3::jsonb, turns = $4::jsonb, version = version + 1, updated_at = now(),
             schema_version = $6::int, data_release = $7, tokens_used = $8::bigint
         WHERE id = $1::uuid AND version = $5::int`,
        [
          session.id,
          JSON.stringify(session.engine.snapshot()),
          JSON.stringify(encodeAnchorTimes(session.anchorTimes)),
          JSON.stringify(turns),
          version,
          SESSION_SCHEMA_VERSION,
          this.features.release ?? null,
          session.tokensUsed,
        ],
      )) as { rowCount: number | null };
    } catch (err) {
      this.cache.delete(session.id);
      throw err;
    }
    if (result.rowCount === 0) {
      this.cache.delete(session.id);
      throw new SessionConflictError(session.id);
    }
    session.version = version + 1;
    this.cache.set({ ...session, turns });
  }
}

/** Everything the agent routes share. Built once, on first use. */
export interface AgentRuntime {
  features: FeatureStore;
  sessions: SessionStore;
  computeAnchorTimes: ComputeAnchorTimes;
  /** Transfers and lines per shortlist commute (R9). */
  computeRouteFacts?: ComputeRouteFacts;
}

/** The release is checked at most this often per process (D15). */
export const RELEASE_CHECK_MS = 60_000;

export interface RuntimeOptions {
  log?: { info(obj: object, msg: string): void };
  /** Time `app.ts` spent loading the rail graph, reported with the cold start. */
  graphMs?: number;
  now?: () => number;
}

/** Wraps `fn` so the first successful call reports how long it took. */
function timeFirstCall<A extends unknown[], R>(fn: (...args: A) => Promise<R>, onFirst: (ms: number) => void) {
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
 * buildApp is synchronous, so the feature store (a few queries) is loaded on
 * the first agent request and memoised; a failed load is retried next request.
 * Once a minute at most, a request also checks whether a newer data release is
 * recorded and, if so, loads a fresh feature store (and with it a fresh
 * session store, so no warm engine outlives its data). A failed check or reload
 * keeps the runtime in use. Route modules share one runtime by calling the
 * returned getter.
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

  // Startup timings: a log line and an agent_events row, each once per process.
  const reportColdStart = (payload: Record<string, unknown>): void => {
    options.log?.info(payload, "agent.cold_start");
    void deps.pool
      .query(`INSERT INTO public.agent_events (kind, payload) VALUES ('cold_start', $1::jsonb)`, [JSON.stringify(payload)])
      .catch(() => undefined);
  };

  const load = async (): Promise<AgentRuntime> => {
    const started = Date.now();
    const features = await loadFeatureStore(deps.pool);
    if (!coldStartReported) {
      coldStartReported = true;
      reportColdStart({ graph_ms: options.graphMs ?? null, features_ms: Date.now() - started, areas: features.areas.length });
    }
    // The first anchor computation of the process also loads the locality samples.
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
