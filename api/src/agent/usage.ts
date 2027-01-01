import { inTransaction, type Db } from "@tokyo/shared/server";

import type { AgentLimits } from "../config.js";
import { homeDb, rowsOf } from "../db.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";

export type UsageKind = "turn" | "session";

export type UsageDecision =
  { ok: true } | { ok: false; status: 429 | 503; code: "DAILY_LIMIT" | "BUDGET_EXHAUSTED" };

interface UsageRow {
  key: string;
  turns: number;
  sessions: number;
  tokens: number;
}

const GLOBAL_KEY = "global";

const UPSERT_USAGE_SQL = `
  INSERT INTO public.agent_usage AS u (day, key, turns, sessions, tokens)
  SELECT (now() AT TIME ZONE 'UTC')::date, key, $2::int, $3::int, $4::int
  FROM unnest($1::text[]) AS key
  ON CONFLICT (day, key) DO UPDATE SET
    turns = u.turns + EXCLUDED.turns,
    sessions = u.sessions + EXCLUDED.sessions,
    tokens = u.tokens + EXCLUDED.tokens
  RETURNING u.key, u.turns, u.sessions, u.tokens
`;

const LIMIT_MESSAGES = {
  DAILY_LIMIT: "Daily limit reached; try again tomorrow.",
  BUDGET_EXHAUSTED: "The agent has used its budget for today; try again tomorrow.",
};

function ipKey(ip: string): string {
  return `ip:${ip}`;
}

async function upsertUsage(
  pool: DbPool,
  ip: string,
  delta: { turns: number; sessions: number; tokens: number },
): Promise<UsageRow[]> {
  return rowsOf<UsageRow>(pool, UPSERT_USAGE_SQL, [
    [ipKey(ip), GLOBAL_KEY],
    delta.turns,
    delta.sessions,
    delta.tokens,
  ]);
}

async function checkAndCount(
  pool: DbPool,
  request: { ip: string; kind: UsageKind },
  limits: AgentLimits,
): Promise<UsageDecision> {
  const isTurn = request.kind === "turn";
  const rows = await upsertUsage(pool, request.ip, {
    turns: isTurn ? 1 : 0,
    sessions: isTurn ? 0 : 1,
    tokens: 0,
  });

  const global = rows.find((row) => row.key === GLOBAL_KEY);
  const budget = limits.AGENT_DAILY_TOKEN_BUDGET;
  if (budget !== undefined && global !== undefined && global.tokens >= budget) {
    return { ok: false, status: 503, code: "BUDGET_EXHAUSTED" };
  }

  const mine = rows.find((row) => row.key === ipKey(request.ip));
  const turnsOverLimit = (mine?.turns ?? 0) > limits.AGENT_DAILY_TURNS_PER_IP;
  const sessionsOverLimit = (mine?.sessions ?? 0) > limits.AGENT_DAILY_SESSIONS_PER_IP;
  const overLimit = isTurn ? turnsOverLimit : sessionsOverLimit;
  return overLimit ? { ok: false, status: 429, code: "DAILY_LIMIT" } : { ok: true };
}

export async function enforceDailyLimit(
  pool: DbPool,
  limits: AgentLimits,
  ip: string,
  kind: UsageKind,
): Promise<void> {
  const decision = await checkAndCount(pool, { ip, kind }, limits);
  if (decision.ok) return;
  throw new ApiError(decision.status, decision.code, LIMIT_MESSAGES[decision.code]);
}

export async function addTokens(pool: DbPool, ip: string, tokens: number): Promise<void> {
  const used = Math.round(tokens);
  if (!(used > 0)) return;
  await upsertUsage(pool, ip, { turns: 0, sessions: 0, tokens: used });
}

// ---- The ledger: what was used and what it cost, by account. Never what was said ----

// A chat message, a choice between homes, a fresh look at the sites.
export type LimitedUse = "turn" | "taste" | "check";

export interface Limit {
  most: number;
  per: "day" | "hour";
}

export interface Use {
  // The feature: a limited use, or the name of the model's task.
  kind: string;
  // What counts towards a limit. 0 for work that failed, whose cost is still recorded.
  units: 0 | 1;
  tokens: number;
  // 0 with tokens above 0 means no price is configured.
  yen: number;
}

// Longer than a turn may take. After that the server died, and the use no longer counts.
const HELD_SECONDS = 75;
const heldKind = (kind: LimitedUse): string => `${kind}_started`;

const PERIOD_START = {
  day: "date_trunc('day', now(), 'Asia/Tokyo')",
  hour: "now() - interval '1 hour'",
};

// $1 the account, $2 the kind, $3 the kind of a use still under way.
const usedSql = (per: Limit["per"]): string =>
  `SELECT coalesce(sum(units), 0)::int AS used FROM public.usage_ledger
   WHERE account_id = $1::uuid AND at >= ${PERIOD_START[per]}
     AND (kind = $2 OR (kind = $3
       AND at > now() - ${String(HELD_SECONDS)} * interval '1 second'))`;

export async function usedSoFar(
  pool: DbPool,
  accountId: string,
  kind: LimitedUse,
  per: Limit["per"],
): Promise<number> {
  const params = [accountId, kind, heldKind(kind)];
  const [row] = await rowsOf<{ used: number }>(pool, usedSql(per), params);
  return row?.used ?? 0;
}

// Null when the limit is reached. The account's row is locked first and the count is a statement of
// its own, so it sees every use held or settled before it, whichever server did that.
export async function reserveUse(
  pool: DbPool,
  accountId: string,
  kind: LimitedUse,
  limit: Limit,
): Promise<string | null> {
  return inTransaction(homeDb(pool), async (db) => {
    await db.query("SELECT 1 FROM auth.users WHERE id = $1::uuid FOR NO KEY UPDATE", [accountId]);
    const [held] = await rowsOf<{ id: string }>(
      db,
      `INSERT INTO public.usage_ledger (account_id, kind)
       SELECT $1::uuid, $3
       WHERE (${usedSql(limit.per)}) < $4::int
       RETURNING ledger_id::text AS id`,
      [accountId, kind, heldKind(kind), limit.most],
    );
    return held?.id ?? null;
  });
}

// Turns a held use into what it came to. When its account was deleted meanwhile, the cost is kept
// under nobody's name.
export async function settleUse(pool: DbPool, held: string, use: Use): Promise<void> {
  if (use.units === 0 && use.tokens === 0) {
    await pool.query("DELETE FROM public.usage_ledger WHERE ledger_id = $1::bigint", [held]);
    return;
  }
  const settled = await rowsOf(
    pool,
    `UPDATE public.usage_ledger SET kind = $2, units = $3::int, tokens = $4::int, yen = $5::numeric
     WHERE ledger_id = $1::bigint RETURNING 1`,
    [held, use.kind, use.units, use.tokens, use.yen],
  );
  if (settled.length === 0) await recordUse(pool, null, use);
}

// Locks the account's row so it can't be deleted halfway. Null, or an account that is gone, is
// recorded as nobody's.
export async function recordUse(pool: DbPool, accountId: string | null, use: Use): Promise<void> {
  if (use.units === 0 && use.tokens === 0) return;
  await pool.query(
    `WITH who AS (SELECT id FROM auth.users WHERE id = $1::uuid FOR KEY SHARE)
     INSERT INTO public.usage_ledger (account_id, kind, units, tokens, yen)
     VALUES ((SELECT id FROM who), $2, $3::int, $4::int, $5::numeric)`,
    [accountId, use.kind, use.units, use.tokens, use.yen],
  );
}

// For deleting an account: what its use cost stays as nameless totals, one a feature and month.
export async function rollUpUse(db: Db, accountId: string): Promise<void> {
  await db.query(
    `WITH gone AS (DELETE FROM public.usage_ledger WHERE account_id = $1::uuid RETURNING *)
     INSERT INTO public.usage_ledger (kind, units, tokens, yen, at)
     SELECT kind, sum(units), sum(tokens), sum(yen), date_trunc('month', at, 'Asia/Tokyo') AS month
     FROM gone GROUP BY kind, month HAVING sum(tokens) > 0 OR sum(yen) > 0`,
    [accountId],
  );
}
