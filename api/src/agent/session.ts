import { randomUUID } from "node:crypto";

import { SessionStateSchema } from "@tokyo/shared";
import type {
  AnchorTimes,
  ComputeAnchorTimes,
  CreateEngine,
  Engine,
  SessionState,
} from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import type { FeatureStore } from "./feature-store.js";

/** `turnId` is on a user turn the client tagged, so a repeat of it can replay the reply. */
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  turnId?: string;
}

export interface AgentSession {
  id: string;
  seed: number;
  engine: Engine;
  anchorTimes: AnchorTimes;
  turns: ChatTurn[];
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
 * Shape of the stored session (agent_sessions.schema_version). Raise it only when a stored row
 * could no longer be read or would mean something else; additive changes do not count.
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
  /** Rebuilds anchor travel times when the stored ones belong to other data; without it stored times are used as they are. */
  computeAnchorTimes?: ComputeAnchorTimes;
}

/** A held lease. `token` identifies the holder; it is the lease's expiry, which each acquire sets anew. */
export interface Lease {
  version: number;
  token: string;
}

/**
 * Where agent sessions live between requests. Callers must `save` after any change to the engine,
 * anchorTimes or turns: with the database store, `get` returns a fresh object rebuilt from the row.
 *
 * A request that changes a session holds its lease: `acquire` before `get`, `release` when done.
 * `save` throws SessionConflictError if the version moved.
 */
export interface SessionStore {
  create(): Promise<AgentSession>;
  get(id: string): Promise<AgentSession | undefined>;
  /** The lease, or null when the session is leased by someone else or does not exist. */
  acquire(id: string, ttlMs: number): Promise<Lease | null>;
  /** Frees the lease only if it is still this holder's: an expired holder must not free its successor's. */
  release(id: string, lease: Lease): Promise<void>;
  save(session: AgentSession): Promise<void>;
}

/** 40 exchanges, MAX_TURNS_PER_SESSION in loop.ts: capping lower would hide old user turns and disable that limit. */
export const MAX_STORED_TURNS = 80;

export const SESSION_TTL_DAYS = 7;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const randomSeed = (): number => Math.floor(Math.random() * 2 ** 31);

type Features = Pick<FeatureStore, "areas" | "params" | "release">;

/**
 * Process-local sessions, for tests and local tooling. `get` returns the same object `create`
 * returned, so mutations are visible without `save`. Use PgSessionStore when more than one process serves requests.
 */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, AgentSession>();
  private readonly leases = new Map<string, number>();
  private readonly makeSeed: () => number;
  private readonly makeId: () => string;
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
    if (session === undefined || (this.leases.get(id) ?? 0) > Date.now())
      return Promise.resolve(null);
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
}

interface CacheEntry {
  version: number;
  session: AgentSession;
  /** A different snapshot than this means someone changed the engine without saving. */
  fingerprint: string;
}

const fingerprint = (engine: Engine): string => JSON.stringify(engine.snapshot());

const cloneAnchorTimes = (times: AnchorTimes): AnchorTimes =>
  Object.fromEntries(Object.entries(times).map(([id, v]) => [id, Float64Array.from(v)]));

/** A copy of what a caller may edit; the engine is shared on purpose, that is the saving. */
const cloneSession = (session: AgentSession): AgentSession => ({
  ...session,
  anchorTimes: cloneAnchorTimes(session.anchorTimes),
  turns: session.turns.map((t) => ({ ...t })),
});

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

  set(session: AgentSession): void {
    this.entries.delete(session.id);
    this.entries.set(session.id, {
      version: session.version ?? 0,
      session: cloneSession(session),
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
 * Sessions in public.agent_sessions, so a chat survives across serverless instances. A `get` whose
 * row is at the version this process last saw returns that session with its warm engine; otherwise
 * it builds an engine from the stored seed and replays the stored state. The lease keeps concurrent
 * requests off one session; the version check catches a lease that expired mid-request.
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
      version: 0,
    };
    await this.pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version, data_release)
       VALUES ($1::uuid, $2::jsonb, '{}'::jsonb, '[]'::jsonb, $3::int, $4)`,
      [
        session.id,
        JSON.stringify(session.engine.snapshot()),
        SESSION_SCHEMA_VERSION,
        this.features.release,
      ],
    );
    try {
      await this.pool.query(
        `DELETE FROM public.agent_sessions WHERE updated_at < now() - make_interval(days => $1::int)`,
        [SESSION_TTL_DAYS],
      );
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
      `SELECT state, anchor_times, turns, version, schema_version, data_release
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

    const cached = this.cache.get(id);
    if (
      cached !== undefined &&
      cached.version === row.version &&
      cached.fingerprint === fingerprint(cached.session.engine)
    ) {
      return cloneSession(cached.session);
    }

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
      version: row.version,
    };
    this.cache.set(session);
    return session;
  }

  /** The stored travel times, or fresh ones when they were made for another release or no longer line up with the areas. */
  private async anchorTimesFor(
    state: SessionState,
    stored: AnchorTimes,
    savedRelease: string | null,
  ): Promise<AnchorTimes> {
    const { areas, release } = this.features;
    const stale =
      savedRelease !== release || Object.values(stored).some((v) => v.length !== areas.length);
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
    const version = session.version ?? 0;
    const turns = session.turns.slice(-MAX_STORED_TURNS);
    this.cache.delete(session.id);
    const result = (await this.pool.query(
      `UPDATE public.agent_sessions
       SET state = $2::jsonb, anchor_times = $3::jsonb, turns = $4::jsonb, version = version + 1, updated_at = now(),
           schema_version = $6::int, data_release = $7
       WHERE id = $1::uuid AND version = $5::int`,
      [
        session.id,
        JSON.stringify(session.engine.snapshot()),
        JSON.stringify(encodeAnchorTimes(session.anchorTimes)),
        JSON.stringify(turns),
        version,
        SESSION_SCHEMA_VERSION,
        this.features.release,
      ],
    )) as { rowCount: number | null };
    if (result.rowCount === 0) throw new SessionConflictError(session.id);
    session.version = version + 1;
    this.cache.set({ ...session, turns });
  }
}
