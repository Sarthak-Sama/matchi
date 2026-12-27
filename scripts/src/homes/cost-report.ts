// pnpm cost:homes [--days 30] [--allow-remote]
// What the model cost, per member and per conversation, beside the caps and the price of the paid
// plan. Reads only, and prints totals: no name, address, conversation id or key.
import type { Pool, PoolClient } from "pg";

import { importApiModule } from "../eval/api-modules.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../lib/db.js";

// The same as shared/src/server/model-gateway.ts and check-wishes.ts, which don't export them.
const VISION_DAILY_YEN = 50;
const VISION_MONTHLY_YEN = 500;
const DAYS_PER_MONTH = 30;

interface Settings {
  AGENT_DAILY_TOKEN_BUDGET?: number;
  AGENT_DAILY_TURNS_PER_IP: number;
  AGENT_DAILY_SESSIONS_PER_IP: number;
  ACCOUNT_TURNS_PER_DAY: number;
  ACCOUNT_TASTE_PER_DAY: number;
  ACCOUNT_CHECKS_PER_HOUR: number;
  AGENT_YEN_PER_MTOK_INPUT?: number;
  AGENT_YEN_PER_MTOK_OUTPUT?: number;
  PLAN_PRICE_YEN?: string;
}

interface Purpose {
  kind: string;
  uses: number;
  tokens: number;
  yen: number;
  // Tokens that were recorded with no price.
  unpriced: number;
}

// A use still under way is kept as "<kind>_started" and has no cost yet.
const PURPOSE_SQL = `
  SELECT kind, sum(units)::int AS uses, sum(tokens)::float8 AS tokens, sum(yen)::float8 AS yen,
    coalesce(sum(tokens) FILTER (WHERE yen = 0), 0)::float8 AS unpriced
  FROM public.usage_ledger
  WHERE at >= now() - make_interval(days => $1::int) AND kind NOT LIKE '%\\_started'
  GROUP BY kind ORDER BY sum(yen) DESC, sum(tokens) DESC, kind`;

const MEMBERS_SQL = `
  WITH each AS (
    SELECT account_id, sum(yen)::float8 AS yen, sum(tokens)::float8 AS tokens,
      bool_or(tokens > 0 AND yen = 0) AS unpriced
    FROM public.usage_ledger
    WHERE at >= now() - make_interval(days => $1::int) AND account_id IS NOT NULL
    GROUP BY account_id)
  SELECT count(*)::int AS members, coalesce(sum(yen), 0)::float8 AS yen,
    coalesce(max(yen), 0)::float8 AS most, coalesce(bool_or(unpriced), false) AS unpriced,
    (SELECT count(*)::int FROM public.entitlements
      WHERE feature = 'homes' AND (until IS NULL OR until > now())) AS entitled
  FROM each`;

// Messages older than the first recorded cost would make each one look cheaper than it was.
const CONVERSATIONS_SQL = `
  SELECT count(DISTINCT session_id)::int AS conversations, count(*)::int AS turns
  FROM public.agent_events
  WHERE kind = 'turn' AND payload->>'outcome' = 'ok' AND payload->>'replayed' = 'false'
    AND created_at >= greatest(now() - make_interval(days => $1::int),
      (SELECT min(at) FROM public.usage_ledger WHERE kind = 'turn'))`;

// Only the two shared rows: the others are keyed by people's internet addresses.
const SPENT_SQL = `
  WITH today AS (SELECT (now() AT TIME ZONE 'UTC')::date AS day)
  SELECT coalesce(sum(tokens) FILTER (WHERE key = 'global' AND u.day = today.day), 0)::float8 AS tokens,
    coalesce(sum(tokens) FILTER (WHERE key = 'vision_milliyen' AND u.day = today.day), 0)::float8
      / 1000 AS "visionDay",
    coalesce(sum(tokens) FILTER (WHERE key = 'vision_milliyen'), 0)::float8 / 1000 AS "visionMonth"
  FROM today LEFT JOIN public.agent_usage u
    ON u.day >= date_trunc('month', today.day)::date AND u.key IN ('global', 'vision_milliyen')`;

function yen(value: number): string {
  const digits = value < 1 ? 4 : value < 100 ? 2 : 0;
  return `¥${value.toLocaleString("en-US", { maximumFractionDigits: digits })}`;
}

const count = (value: number): string => value.toLocaleString("en-US");

// A total with unpriced tokens in it is a floor, and one made of nothing else is not known.
function amount(value: number, hasUnpriced: boolean): string {
  if (!hasUnpriced) return yen(value);
  return value > 0 ? `at least ${yen(value)}` : "not known";
}

async function one<Row extends object>(
  db: PoolClient,
  sql: string,
  params: unknown[] = [],
): Promise<Row> {
  const { rows } = await db.query<Row>(sql, params);
  return rows[0]!;
}

function printPurposes(purposes: readonly Purpose[]): void {
  console.log("\nBy purpose");
  console.log(`  ${"".padEnd(18)}${"uses".padStart(8)}${"tokens".padStart(14)}  yen`);
  for (const row of purposes) {
    console.log(
      `  ${row.kind.padEnd(18)}${count(row.uses).padStart(8)}${count(row.tokens).padStart(14)}  ` +
        amount(row.yen, row.unpriced > 0),
    );
  }
  if (purposes.length === 0) console.log("  nothing recorded");
}

async function printMembers(db: PoolClient, days: number, price: number | null): Promise<void> {
  const row = await one<{
    members: number;
    yen: number;
    most: number;
    unpriced: boolean;
    entitled: number;
  }>(db, MEMBERS_SQL, [days]);
  console.log("\nPer member (signed-in accounts that used something)");
  console.log(
    `  ${count(row.members)} used it; ${count(row.entitled)} may use home search by plan or grant now`,
  );
  if (row.members === 0) return;
  const average = row.yen / row.members;
  const monthly = (average / days) * DAYS_PER_MONTH;
  console.log(`  average over ${String(days)} days   ${amount(average, row.unpriced)}`);
  console.log(`  average per 30 days    ${amount(monthly, row.unpriced)}`);
  console.log(`  the dearest one        ${amount(row.most, row.unpriced)}`);
  if (price !== null && monthly > 0) {
    const share = ((100 * monthly) / price).toFixed(1);
    console.log(
      `  of the plan's ${yen(price)} a month: ${row.unpriced ? "at least " : ""}${share}%`,
    );
  }
}

async function printConversations(db: PoolClient, days: number, turn?: Purpose): Promise<void> {
  const row = await one<{ conversations: number; turns: number }>(db, CONVERSATIONS_SQL, [days]);
  console.log("\nPer conversation (chat messages only, signed in or not)");
  console.log(
    `  ${count(row.conversations)} conversations with ${count(row.turns)} answered messages`,
  );
  if (row.conversations === 0 || turn === undefined) return;
  const unpriced = turn.unpriced > 0;
  console.log(`  a conversation  ${amount(turn.yen / row.conversations, unpriced)}`);
  console.log(`  a message       ${amount(turn.yen / Math.max(1, row.turns), unpriced)}`);
  console.log("  Deleted conversations are no longer counted, though what they cost still is.");
}

async function printCaps(db: PoolClient, settings: Settings): Promise<void> {
  const { turnLimitsFrom } = await importApiModule<{
    turnLimitsFrom: (s: Settings) => { maxTokensPerTurn: number; maxTokensPerSession: number };
  }>("agent/turn.ts");
  const turn = turnLimitsFrom(settings);
  const spent = await one<{ tokens: number; visionDay: number; visionMonth: number }>(
    db,
    SPENT_SQL,
  );
  const budget = settings.AGENT_DAILY_TOKEN_BUDGET;
  const visionDay = Number(process.env["VISION_DAILY_YEN"] || VISION_DAILY_YEN);
  const visionMonth = Number(process.env["VISION_MONTHLY_YEN"] || VISION_MONTHLY_YEN);
  const lines: [string, string][] = [
    [
      "chat tokens a day, everyone",
      `${budget === undefined ? "NO LIMIT (AGENT_DAILY_TOKEN_BUDGET unset)" : count(budget)}, ` +
        `${count(spent.tokens)} used today`,
    ],
    ["chat tokens a message", count(turn.maxTokensPerTurn)],
    ["chat tokens a conversation", count(turn.maxTokensPerSession)],
    ["pictures and wishes a day", `${yen(visionDay)}, ${yen(spent.visionDay)} used today`],
    [
      "no new wish checks after, a month",
      `${yen(visionMonth)}, ${yen(spent.visionMonth)} used this month`,
    ],
    ["messages a day, an address", count(settings.AGENT_DAILY_TURNS_PER_IP)],
    ["new conversations a day, an address", count(settings.AGENT_DAILY_SESSIONS_PER_IP)],
    ["messages a day, a plan", count(settings.ACCOUNT_TURNS_PER_DAY)],
    ["choices between homes a day, a plan", count(settings.ACCOUNT_TASTE_PER_DAY)],
    ["fresh looks an hour, a plan", count(settings.ACCOUNT_CHECKS_PER_HOUR)],
  ];
  console.log("\nCaps, as set where this runs");
  for (const [name, value] of lines) console.log(`  ${name.padEnd(37)}${value}`);
}

async function report(db: PoolClient, settings: Settings, days: number): Promise<void> {
  const price = settings.PLAN_PRICE_YEN ? Number(settings.PLAN_PRICE_YEN) : null;
  const { rows } = await db.query<Purpose>(PURPOSE_SQL, [days]);
  const total = rows.reduce((sum, row) => sum + row.yen, 0);
  const unpriced = rows.reduce((sum, row) => sum + row.unpriced, 0);

  console.log(`Model cost, last ${String(days)} days`);
  console.log(`  total ${amount(total, unpriced > 0)}`);
  console.log(
    `  paid plan ${price === null ? "has no price set (PLAN_PRICE_YEN)" : `${yen(price)} a month with tax`}`,
  );
  const hasPrices =
    settings.AGENT_YEN_PER_MTOK_INPUT !== undefined &&
    settings.AGENT_YEN_PER_MTOK_OUTPUT !== undefined;
  if (!hasPrices) {
    console.log(
      "\nAGENT_YEN_PER_MTOK_INPUT and AGENT_YEN_PER_MTOK_OUTPUT are not both set, so chat is\n" +
        "recorded in tokens only and its cost in yen can't be known. Set both from the provider's\n" +
        "price list; messages already recorded stay without a price.",
    );
  }
  if (unpriced > 0) console.log(`\n${count(unpriced)} tokens here were recorded without a price.`);
  console.log(
    "Pictures and wish checks use the provider's own stated cost when it gives one, and otherwise\n" +
      "the two prices above, or a deliberately high guess when they are unset.",
  );

  printPurposes(rows);
  await printMembers(db, days, price);
  await printConversations(
    db,
    days,
    rows.find((row) => row.kind === "turn"),
  );
  await printCaps(db, settings);
}

async function readOnly(pool: Pool, work: (db: PoolClient) => Promise<void>): Promise<void> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN TRANSACTION READ ONLY");
    await work(db);
  } finally {
    await db.query("ROLLBACK");
    db.release();
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const days = Number(parseFlagValue(argv, "--days") ?? DAYS_PER_MONTH);
  if (!Number.isInteger(days) || days < 1)
    throw new Error("--days takes a whole number of 1 or more");
  if (!argv.includes("--allow-remote")) {
    try {
      assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
    } catch (error) {
      throw new Error(
        `${(error as Error).message}. To read a hosted database, add --allow-remote.`,
        { cause: error },
      );
    }
  }
  const { loadConfig } = await importApiModule<{ loadConfig: () => Settings }>("config.ts");
  const settings = loadConfig();
  await withPool((pool) => readOnly(pool, (db) => report(db, settings, days)));
}

runIfMain(import.meta.url, main, "message-only");
