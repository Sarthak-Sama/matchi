import { randomUUID } from "node:crypto";

import { SESSION_TTL_DAYS, SessionStateSchema, WATCH_KEEP_DAYS } from "@tokyo/shared";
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

// Each cached session holds an area matrix or two of about 15 MB.
const SESSION_CACHE_SIZE = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const minutesToJson = (minutes: number): number | null =>
  Number.isFinite(minutes) ? minutes : null;

const minutesFromJson = (value: unknown): number =>
  typeof value === "number" ? value : Number.NaN;

export function encodeAnchorTimes(times: AnchorTimes): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  for (const [id, minutes] of Object.entries(times)) out[id] = Array.from(minutes, minutesToJson);
  return out;
}

function decodeAnchorTimes(raw: unknown): AnchorTimes {
  const out: AnchorTimes = {};
  if (raw === null || typeof raw !== "object") return out;
  for (const [id, minutes] of Object.entries(raw)) {
    if (Array.isArray(minutes)) out[id] = Float64Array.from(minutes, minutesFromJson);
  }
  return out;
}

function isChatTurn(value: unknown): value is ChatTurn {
  if (value === null || typeof value !== "object") return false;
  if (!("role" in value) || !("content" in value)) return false;
  return (value.role === "user" || value.role === "assistant") && typeof value.content === "string";
}

const decodeTurns = (raw: unknown): ChatTurn[] =>
  Array.isArray(raw) ? raw.filter(isChatTurn) : [];

interface SessionRow {
  state: unknown;
  anchor_times: unknown;
  turns: unknown;
  version: number;
  schema_version: number;
  data_release: string | null;
  /** node-postgres returns bigint as a string. */
  tokens_used: string;
}

interface CacheEntry {
  version: number;
  session: AgentSession;
  fingerprint: string;
}

const fingerprint = (engine: Engine): string => JSON.stringify(engine.snapshot());

class LruSessionCache {
  private readonly entries = new Map<string, CacheEntry>();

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
    if (this.entries.size > SESSION_CACHE_SIZE) {
      const leastRecentlyUsed = this.entries.keys().next();
      if (!leastRecentlyUsed.done) this.entries.delete(leastRecentlyUsed.value);
    }
  }

  delete(id: string): void {
    this.entries.delete(id);
  }
}

export async function deleteSessionData(pool: DbPool, id: string): Promise<"deleted" | "busy"> {
  const [row] = await rowsOf<{ busy: boolean }>(
    pool,
    // One statement, and nothing is deleted while a turn holds the lease: its final save and event would land after the delete.
    `WITH busy AS (SELECT 1 FROM public.agent_sessions WHERE id = $1 AND lease_until >= now()),
          s AS (DELETE FROM public.agent_sessions WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          o AS (DELETE FROM public.session_outcomes WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          e AS (DELETE FROM public.agent_events WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy))
     SELECT EXISTS (SELECT 1 FROM busy) AS busy`,
    [id],
  );
  return row?.busy === true ? "busy" : "deleted";
}

// A conversation with a watch is kept far longer than others, so when it goes, its events and shared
// answers go too. Those of other conversations outlive them (0020, 0038). A visit moves updated_at,
// so the row is checked again if one lands while this waits.
export async function deleteExpiredSessions(pool: DbPool): Promise<number> {
  const [row] = await rowsOf<{ deleted: number }>(
    pool,
    `WITH d AS (
       DELETE FROM public.agent_sessions s
       WHERE s.updated_at < now() - make_interval(days => $1::int)
         AND (s.updated_at < now() - make_interval(days => $2::int)
              OR NOT EXISTS (SELECT 1 FROM public.watches w WHERE w.session_id = s.id))
       RETURNING s.id),
     watched AS (SELECT DISTINCT d.id FROM d JOIN public.watches w ON w.session_id = d.id),
     o AS (DELETE FROM public.session_outcomes WHERE session_id IN (SELECT id FROM watched)),
     e AS (DELETE FROM public.agent_events WHERE session_id IN (SELECT id FROM watched))
     SELECT count(*)::int AS deleted FROM d`,
    [SESSION_TTL_DAYS, WATCH_KEEP_DAYS],
  );
  return row?.deleted ?? 0;
}

export interface PgSessionStoreOptions extends SessionStoreOptions {
  computeAnchorTimes?: ComputeAnchorTimes;
}

export class PgSessionStore implements SessionStore {
  private readonly makeSeed: () => number;
  private readonly makeId: () => string;
  private readonly computeAnchorTimes: ComputeAnchorTimes | undefined;
  private readonly cache = new LruSessionCache();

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
    await deleteExpiredSessions(this.pool).catch(() => undefined);
    return session;
  }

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

    // Never restore the cached engine in place: a request in flight may still be using it.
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

  private async anchorTimesFor(
    state: SessionState,
    stored: AnchorTimes,
    savedRelease: string | null,
  ): Promise<AnchorTimes> {
    const { areas, release } = this.features;
    const madeForOtherData =
      savedRelease !== (release ?? null) ||
      Object.values(stored).some((minutes) => minutes.length !== areas.length);
    const { anchors } = state.profile;
    if (!madeForOtherData || this.computeAnchorTimes === undefined || anchors.length === 0)
      return stored;
    try {
      return (await this.computeAnchorTimes(anchors, areas)).times;
    } catch {
      return stored;
    }
  }

  async acquire(id: string, ttlMs: number): Promise<Lease | null> {
    if (!UUID.test(id)) return null;
    // clock_timestamp(), not now(): acquires within one transaction would otherwise share a timestamp.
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
