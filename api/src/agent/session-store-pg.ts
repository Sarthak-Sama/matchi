import { randomUUID } from "node:crypto";

import { SESSION_TTL_DAYS, SessionStateSchema, WATCH_KEEP_DAYS } from "@tokyo/shared";
import type {
  AnchorTimes,
  ComputeAnchorTimes,
  CreateEngine,
  Engine,
  SessionState,
} from "@tokyo/shared";

import { z } from "zod";

import { inTransaction, type Db } from "@tokyo/shared/server";

import type { DbPool } from "../db.js";
import { homeDb, rowsOf } from "../db.js";
import { LastShownSchema } from "../homes/service.js";
import { dropOutdatedRecalls } from "./memories.js";
import { mayUse, type Viewer } from "./session-guard.js";
import { rollUpUse } from "./usage.js";
import {
  MAX_STORED_TURNS,
  SESSION_SCHEMA_VERSION,
  SessionConflictError,
  SessionOutdatedError,
  copySession,
  newSession,
  randomSeed,
  titleOf,
} from "./session.js";
import type {
  AgentSession,
  ChatTurn,
  Lease,
  SessionStore,
  SessionStoreOptions,
  StoreFeatures,
} from "./session.js";

// In a talk about areas each holds a matrix or two of about 15 MB, about homes two of about 4 MB.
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
  account_id: string | null;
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

// Outcomes and events have no foreign key (0020, 0038). The caller holds the rows' locks: both are
// only written under a lock on the conversation, so none can land after this.
async function deleteConversations(db: Db, ids: readonly string[]): Promise<void> {
  for (const [table, column] of [
    ["session_outcomes", "session_id"],
    ["agent_events", "session_id"],
    ["agent_sessions", "id"],
  ] as const) {
    await db.query(`DELETE FROM public.${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
  }
}

// Nothing is deleted while a turn holds the lease: the person is still reading its reply.
export async function deleteSessionData(
  pool: DbPool,
  id: string,
  viewer: Viewer,
): Promise<"deleted" | "busy" | "not_yours"> {
  return inTransaction(homeDb(pool), async (db) => {
    const [row] = await rowsOf<{ owner: string | null; busy: boolean | null }>(
      db,
      `SELECT account_id AS owner, lease_until >= now() AS busy
       FROM public.agent_sessions WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!mayUse(row?.owner, viewer)) return "not_yours";
    if (row?.busy === true) return "busy";
    await deleteConversations(db, [id]);
    return "deleted";
  });
}

// Does not wait for a turn in flight. That turn finds its conversation gone: its next save fails,
// which stops it, and its event is not written.
export async function deleteAccount(
  pool: DbPool,
  account: { id: string; email: string },
  // Ends what the account pays for. When it throws, nothing is deleted.
  endPayments: (db: Db) => Promise<void>,
): Promise<void> {
  await inTransaction(homeDb(pool), async (db) => {
    // Locked first, so nothing more can be filed under the account meanwhile.
    await db.query("SELECT 1 FROM auth.users WHERE id = $1 FOR UPDATE", [account.id]);
    const owned = await rowsOf<{ id: string }>(
      db,
      "SELECT id FROM public.agent_sessions WHERE account_id = $1 ORDER BY id FOR UPDATE",
      [account.id],
    );
    await deleteConversations(
      db,
      owned.map((row) => row.id),
    );
    // Unused sign-in links and passkey requests name the person inside a JSON text.
    await db.query(
      `DELETE FROM auth.verifications
       WHERE strpos(value, $1) > 0 OR strpos(value, to_json($2::text)::text) > 0`,
      [account.id, account.email],
    );
    await rollUpUse(db, account.id);
    // Late, because it can't be undone.
    await endPayments(db);
    // Everything else refers to this row and goes with it.
    await db.query("DELETE FROM auth.users WHERE id = $1", [account.id]);
  });
}

// A watch carries the account of its conversation.
export async function fileWatches(db: DbPool, sessionId: string): Promise<void> {
  await db.query(
    `UPDATE public.watches w SET account_id = s.account_id FROM public.agent_sessions s
     WHERE s.id = $1::uuid AND w.session_id = s.id AND w.account_id IS DISTINCT FROM s.account_id`,
    [sessionId],
  );
}

// False when it is gone or belongs to someone else. Of two claims at once, the second waits for the
// first and then finds an owner. Claiming one's own again changes nothing.
export async function claimSession(
  pool: DbPool,
  id: string,
  accountId: string,
  title: string | null,
): Promise<boolean> {
  return inTransaction(homeDb(pool), async (db) => {
    const { rows } = await db.query(
      `UPDATE public.agent_sessions SET account_id = $2::uuid, title = coalesce(title, $3)
       WHERE id = $1::uuid AND (account_id IS NULL OR account_id = $2::uuid) RETURNING id`,
      [id, accountId, title],
    );
    if (rows.length === 0) return false;
    await fileWatches(db, id);
    return true;
  });
}

// A conversation with an owner stays until they delete it. One with a watch is kept far longer than
// others, so when it goes, its events and shared answers go too. Those of other conversations outlive
// them (0020, 0038). A visit or a claim changes the row, so it is checked again if one lands while
// this waits.
export async function deleteExpiredSessions(pool: DbPool): Promise<number> {
  const [row] = await rowsOf<{ deleted: number }>(
    pool,
    `WITH d AS (
       DELETE FROM public.agent_sessions s
       WHERE s.account_id IS NULL AND s.updated_at < now() - make_interval(days => $1::int)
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

const ToldSchema = z.array(z.string());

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

  async create(accountId: string | null = null): Promise<AgentSession> {
    const seed = this.makeSeed();
    const session = newSession(this.createEngine, this.features, seed, this.makeId());
    const [ownerColumn, ownerValue] =
      accountId === null ? ["", ""] : [", account_id", ", $5::uuid"];
    await this.pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version, data_release${ownerColumn})
       VALUES ($1::uuid, $2::jsonb, '{}'::jsonb, '[]'::jsonb, $3::int, $4${ownerValue})`,
      [
        session.id,
        JSON.stringify(session.engine.snapshot()),
        SESSION_SCHEMA_VERSION,
        this.features.release ?? null,
        ...(accountId === null ? [] : [accountId]),
      ],
    );
    await deleteExpiredSessions(this.pool).catch(() => undefined);
    return { ...session, accountId };
  }

  async get(id: string): Promise<AgentSession | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await rowsOf<SessionRow>(
      this.pool,
      `SELECT state, anchor_times, turns, version, schema_version, data_release, tokens_used,
         account_id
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
    // Claiming does not move the version, so the owner always comes from the row.
    const accountId = row.account_id ?? null;
    const lastShown = LastShownSchema.safeParse((row.state as { shown?: unknown }).shown);
    const lastTold = ToldSchema.safeParse((row.state as { told?: unknown }).told);
    const shown = {
      shown: lastShown.success ? lastShown.data : undefined,
      told: lastTold.success ? lastTold.data : undefined,
    };
    if (cached !== undefined) return { ...cached, ...shown, accountId };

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
      accountId,
      seed: state.data.seed,
      engine,
      anchorTimes,
      turns: decodeTurns(row.turns),
      tokensUsed: Number(row.tokens_used),
      version: row.version,
      ...shown,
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

  async acquire(id: string, ttlMs: number, viewer?: string | null): Promise<Lease | null> {
    if (!UUID.test(id)) return null;
    // clock_timestamp(), not now(): acquires within one transaction would otherwise share a timestamp.
    const [row] = await rowsOf<{ version: number; token: string }>(
      this.pool,
      `UPDATE public.agent_sessions
       SET lease_until = clock_timestamp() + $2::int * interval '1 millisecond'
       WHERE id = $1::uuid AND (lease_until IS NULL OR lease_until < now())
         ${viewer === undefined ? "" : "AND (account_id IS NULL OR account_id = $3::uuid)"}
       RETURNING version, lease_until::text AS token`,
      viewer === undefined ? [id, ttlMs] : [id, ttlMs, viewer],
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

  async keepShown({ id, version, shown }: AgentSession): Promise<void> {
    await this.pool.query(
      `UPDATE public.agent_sessions SET state = jsonb_set(state, '{shown}', $3::jsonb)
       WHERE id = $1::uuid AND version = $2::int`,
      [id, version, JSON.stringify(shown)],
    );
  }

  async save(session: AgentSession): Promise<void> {
    dropOutdatedRecalls(session.engine);
    const turns = session.turns.slice(-MAX_STORED_TURNS);
    this.cache.delete(session.id);
    const result = (await this.pool.query(
      `UPDATE public.agent_sessions
       SET state = $2::jsonb, anchor_times = $3::jsonb, turns = $4::jsonb, version = version + 1, updated_at = now(),
           schema_version = $6::int, data_release = $7, title = coalesce(title, $8), tokens_used = $9::bigint
       WHERE id = $1::uuid AND version = $5::int`,
      [
        session.id,
        JSON.stringify({ ...session.engine.snapshot(), shown: session.shown, told: session.told }),
        JSON.stringify(encodeAnchorTimes(session.anchorTimes)),
        JSON.stringify(turns),
        session.version,
        SESSION_SCHEMA_VERSION,
        this.features.release ?? null,
        session.accountId ? titleOf(session) : null,
        session.tokensUsed,
      ],
    )) as { rowCount: number | null };
    if (result.rowCount === 0) throw new SessionConflictError(session.id);
    session.version += 1;
    this.cache.set({ ...session, turns });
  }
}
