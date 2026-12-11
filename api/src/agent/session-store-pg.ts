import { randomUUID } from "node:crypto";

import { SESSION_TTL_DAYS, SessionStateSchema } from "@tokyo/shared";
import type {
  AnchorTimes,
  ComputeAnchorTimes,
  CreateEngine,
  Engine,
  SessionState,
} from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import {
  MAX_STORED_TURNS,
  SESSION_SCHEMA_VERSION,
  SessionConflictError,
  SessionOutdatedError,
  copySession,
  newSession,
  randomSeed,
} from "./session.js";
import type {
  AgentSession,
  ChatTurn,
  Lease,
  SessionStore,
  SessionStoreOptions,
  StoreFeatures,
} from "./session.js";

const SESSION_CACHE_SIZE = 64;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** JSON has no NaN: unreachable minutes are stored as null and read back as NaN. */
export function encodeAnchorTimes(times: AnchorTimes): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  for (const [id, v] of Object.entries(times))
    out[id] = Array.from(v, (x) => (Number.isFinite(x) ? x : null));
  return out;
}

function decodeAnchorTimes(raw: unknown): AnchorTimes {
  const out: AnchorTimes = {};
  if (raw === null || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v))
      out[id] = Float64Array.from(v, (x) => (typeof x === "number" ? x : Number.NaN));
  }
  return out;
}

function decodeTurns(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (t): t is ChatTurn =>
      t !== null &&
      typeof t === "object" &&
      ((t as { role?: unknown }).role === "user" ||
        (t as { role?: unknown }).role === "assistant") &&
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

/** Least recently used first out; a Map keeps insertion order, so a touched key moves to the end. */
class SessionCache {
  private readonly entries = new Map<string, CacheEntry>();

  /** A copy of the cached session when it is at `version` and its engine was not changed since; the engine itself is shared on purpose, that is the saving. */
  getCurrent(id: string, version: number): AgentSession | undefined {
    const entry = this.entries.get(id);
    if (entry === undefined) return undefined;
    this.entries.delete(id);
    this.entries.set(id, entry);
    if (entry.version !== version || entry.fingerprint !== fingerprint(entry.session.engine))
      return undefined;
    return copySession(entry.session);
  }

  set(session: AgentSession): void {
    this.entries.delete(session.id);
    this.entries.set(session.id, {
      version: session.version,
      session: copySession(session),
      fingerprint: fingerprint(session.engine),
    });
    if (this.entries.size > SESSION_CACHE_SIZE)
      this.entries.delete(this.entries.keys().next().value as string);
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
  const [row] = await rowsOf<{ busy: boolean }>(
    pool,
    `WITH busy AS (SELECT 1 FROM public.agent_sessions WHERE id = $1 AND lease_until >= now()),
          s AS (DELETE FROM public.agent_sessions WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          o AS (DELETE FROM public.session_outcomes WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          e AS (DELETE FROM public.agent_events WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy))
     SELECT EXISTS (SELECT 1 FROM busy) AS busy`,
    [id],
  );
  return row?.busy === true ? "busy" : "deleted";
}

/**
 * Deletes sessions untouched for the TTL and returns how many. Outcomes and
 * events stay: a consented outcome outlives its session by design, and events
 * carry no chat text.
 */
export async function deleteExpiredSessions(pool: DbPool): Promise<number> {
  const [row] = await rowsOf<{ deleted: number }>(
    pool,
    `WITH d AS (DELETE FROM public.agent_sessions WHERE updated_at < now() - make_interval(days => $1::int) RETURNING 1)
     SELECT count(*)::int AS deleted FROM d`,
    [SESSION_TTL_DAYS],
  );
  return row?.deleted ?? 0;
}

export interface PgSessionStoreOptions extends SessionStoreOptions {
  /** Rebuilds anchor travel times when the stored ones belong to other data. Without it stored times are used as they are. */
  computeAnchorTimes?: ComputeAnchorTimes;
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
    private readonly features: StoreFeatures,
    options: PgSessionStoreOptions = {},
  ) {
    this.makeSeed = options.makeSeed ?? randomSeed;
    this.makeId = options.makeId ?? randomUUID;
    this.computeAnchorTimes = options.computeAnchorTimes;
  }

  async create(): Promise<AgentSession> {
    const seed = this.makeSeed();
    const session = newSession(this.createEngine, this.features, seed, this.makeId());
    await this.pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version, data_release)
       VALUES ($1::uuid, $2::jsonb, '{}'::jsonb, '[]'::jsonb, $3::int, $4)`,
      [
        session.id,
        JSON.stringify(session.engine.snapshot()),
        SESSION_SCHEMA_VERSION,
        this.features.release ?? null,
      ],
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
    const [row] = await rowsOf<SessionRow>(
      this.pool,
      `SELECT state, anchor_times, turns, version, schema_version, data_release, tokens_used
       FROM public.agent_sessions WHERE id = $1::uuid`,
      [id],
    );
    if (row === undefined) {
      this.cache.delete(id);
      return undefined;
    }
    const state = SessionStateSchema.safeParse(row.state);
    if (row.schema_version !== SESSION_SCHEMA_VERSION || !state.success)
      throw new SessionOutdatedError(id);

    const cached = this.cache.getCurrent(id, row.version);
    if (cached !== undefined) return cached;

    // A fresh engine, never the cached one restored in place: a request in flight may still be using that.
    const anchorTimes = await this.anchorTimesFor(
      state.data,
      decodeAnchorTimes(row.anchor_times),
      row.data_release,
    );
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
  private async anchorTimesFor(
    state: SessionState,
    stored: AnchorTimes,
    savedRelease: string | null,
  ): Promise<AnchorTimes> {
    const { areas, release } = this.features;
    const stale =
      savedRelease !== (release ?? null) ||
      Object.values(stored).some((v) => v.length !== areas.length);
    if (!stale || this.computeAnchorTimes === undefined || state.profile.anchors.length === 0)
      return stored;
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
    const [row] = await rowsOf<{ version: number; token: string }>(
      this.pool,
      `UPDATE public.agent_sessions
       SET lease_until = clock_timestamp() + $2::int * interval '1 millisecond'
       WHERE id = $1::uuid AND (lease_until IS NULL OR lease_until < now())
       RETURNING version, lease_until::text AS token`,
      [id, ttlMs],
    );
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
    const turns = session.turns.slice(-MAX_STORED_TURNS);
    this.cache.delete(session.id);
    const result = (await this.pool.query(
      `UPDATE public.agent_sessions
       SET state = $2::jsonb, anchor_times = $3::jsonb, turns = $4::jsonb, version = version + 1, updated_at = now(),
           schema_version = $6::int, data_release = $7, tokens_used = $8::bigint
       WHERE id = $1::uuid AND version = $5::int`,
      [
        session.id,
        JSON.stringify(session.engine.snapshot()),
        JSON.stringify(encodeAnchorTimes(session.anchorTimes)),
        JSON.stringify(turns),
        session.version,
        SESSION_SCHEMA_VERSION,
        this.features.release ?? null,
        session.tokensUsed,
      ],
    )) as { rowCount: number | null };
    if (result.rowCount === 0) throw new SessionConflictError(session.id);
    session.version += 1;
    this.cache.set({ ...session, turns });
  }
}
