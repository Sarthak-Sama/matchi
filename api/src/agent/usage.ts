import type { AgentLimits } from "../config.js";
import { rowsOf } from "../db.js";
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
