// Scripted personas: does the whole agent behave? (docs/plans/agent-harness-plan.md, "Evaluation", "Scripted personas".)
// Replays each persona --repeat times against a RUNNING API (POST /v1/agent/session, then /v1/agent/turn as an event stream)
// and applies the checks of personas/checks.ts to every transcript. It needs a live model behind the API, so it is not run in CI.
//
//   pnpm eval:personas [--repeat 5] [--base-url URL] [--persona id] [--out path] [--allow-prod]
//     [--max-p95-ms 30000] [--max-tokens-per-turn 35000] [--diff] [--write-baseline] [--judge]
//   pnpm eval:personas --calibrate labels.jsonl   judge vs labelled replies as Cohen's kappa; runs no personas
// Base URL: --base-url, else AGENT_BASE_URL, else http://localhost:4000. Production needs --allow-prod (personas/run-info.ts).
// DATABASE_URL (the database behind the API under test) lets the run read the server's turn records; without it the
// markup-leak check and the token budget are n/a. AGENT_MODEL names the model in the run summary.
// Output: a timestamped file in scripts/src/eval/out/ and one summary line appended to history.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { AgentStreamEventSchema } from "@tokyo/shared";
import type { AgentStreamEvent } from "@tokyo/shared";
import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { createPool } from "../lib/db.js";
import {
  diffBaseline,
  emptyBaseline,
  formatDiff,
  updateBaseline,
  type Baseline,
} from "./personas/baseline.js";
import { ALL_PERSONAS, type Persona } from "./personas/catalog.js";
import {
  GENERIC_CHECKS,
  asRecord,
  eventsOfType,
  replyText,
  type CheckResult,
  type Transcript,
} from "./personas/checks.js";
import {
  calibrate,
  createJudgeModel,
  formatScores,
  meanScores,
  tryJudgeReply,
  type JudgeModel,
  type JudgeScores,
} from "./personas/judge.js";
import {
  DEFAULT_MAX_P95_MS,
  DEFAULT_MAX_TOKENS_PER_TURN,
  formatPerf,
  perfFailures,
  summarisePerf,
  type PerfBudgets,
  type PerfSummary,
} from "./personas/perf.js";
import { assertMayTarget, collectRunInfo, type RunInfo } from "./personas/run-info.js";
import { fetchTurnRecords, type TurnRecordPayload } from "./personas/turn-records.js";
import { wilsonInterval, type Interval } from "./stats.js";

const DEFAULT_BASE_URL = "http://localhost:4000";
const DEFAULT_REPEAT = 5;
/** A turn request (headers and the whole stream) that outlasts this is abandoned; the API's own turn deadline is 60 s. */
const TURN_TIMEOUT_MS = 90_000;

export function runChecks(t: Transcript, persona: Persona): CheckResult[] {
  return [...GENERIC_CHECKS.map((c) => c(t)), ...persona.checks.map((c) => c(t))];
}

export const personaPasses = (results: readonly CheckResult[]): boolean =>
  results.every((r) => r.status !== "fail" || r.severity === "expected");

export interface ExpectedScore {
  passed: number;
  total: number;
}

/** The heuristic checks, scored apart from the pass/fail verdict; n/a checks are not counted. */
export function expectedScore(results: readonly CheckResult[]): ExpectedScore {
  const scored = results.filter((r) => r.severity === "expected" && r.status !== "n/a");
  return { passed: scored.filter((r) => r.status === "pass").length, total: scored.length };
}

/** Parses a text/event-stream body into AgentStreamEvents; frames that do not validate go to `invalid`. */
export function parseSse(body: string): { events: AgentStreamEvent[]; invalid: string[] } {
  const events: AgentStreamEvent[] = [];
  const invalid: string[] = [];
  for (const frame of body.replace(/\r\n/g, "\n").split("\n\n")) {
    const trimmed = frame.trim();
    if (trimmed === "") continue;
    const data = trimmed
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    try {
      const parsed = AgentStreamEventSchema.safeParse(JSON.parse(data));
      if (parsed.success) events.push(parsed.data as AgentStreamEvent);
      else invalid.push(trimmed.slice(0, 200));
    } catch {
      invalid.push(trimmed.slice(0, 200));
    }
  }
  return { events, invalid };
}

/** Matches the API's per-minute limiter window (api/src/application.ts RATE_LIMIT_WINDOW). */
const RATE_LIMIT_BACKOFF_MS = 15_000;
export const MAX_RATE_LIMIT_WAIT_MS = 60_000;
export const MAX_RATE_LIMIT_RETRIES = 3;

/** Seconds in Retry-After, else a bounded backoff that grows with each attempt (attempt 0 is the first retry). */
export function rateLimitWaitMs(retryAfter: string | null, attempt: number): number {
  const seconds = retryAfter === null || retryAfter.trim() === "" ? NaN : Number(retryAfter);
  const wanted =
    Number.isFinite(seconds) && seconds >= 0
      ? seconds * 1000
      : RATE_LIMIT_BACKOFF_MS * (attempt + 1);
  return Math.min(wanted, MAX_RATE_LIMIT_WAIT_MS);
}

const sleepMs = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * POSTs a turn, waiting and retrying when the per-minute limiter answers 429, so a fast eval does not measure its own burst.
 * A 429 that outlasts the retries is returned as is and fails "stream completes". DAILY_LIMIT is not retried: it will not clear in a minute.
 */
export async function postTurn(
  fetchImpl: typeof fetch,
  url: string,
  body: string,
  sleep: (ms: number) => Promise<void> = sleepMs,
): Promise<{ res: Response; text: string }> {
  for (let attempt = 0; ; attempt++) {
    // One deadline per attempt, covering the stream, so a hung model cannot hang the run.
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
    });
    const text = await res.text();
    if (res.status !== 429 || attempt >= MAX_RATE_LIMIT_RETRIES || text.includes("DAILY_LIMIT"))
      return { res, text };
    const wait = rateLimitWaitMs(res.headers.get("retry-after"), attempt);
    console.warn(
      `rate limited (429) on ${url}; waiting ${Math.round(wait / 1000)}s before retry ${attempt + 1}/${MAX_RATE_LIMIT_RETRIES}`,
    );
    await sleep(wait);
  }
}

async function runPersona(
  persona: Persona,
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Transcript> {
  const transcript: Transcript = { persona: persona.id, sessionId: null, turns: [], probes: {} };
  const created = await fetchImpl(`${baseUrl}/v1/agent/session`, { method: "POST" });
  if (!created.ok) throw new Error(`POST /v1/agent/session answered ${created.status}`);
  const sessionId = (asRecord(await created.json())?.["sessionId"] as string | undefined) ?? null;
  if (!sessionId) throw new Error("POST /v1/agent/session returned no sessionId");
  transcript.sessionId = sessionId;

  for (const m of persona.messages) {
    const message = typeof m === "string" ? m : m(transcript);
    const startedAt = Date.now();
    let answered: { res: Response; text: string };
    try {
      answered = await postTurn(
        fetchImpl,
        `${baseUrl}/v1/agent/turn`,
        JSON.stringify({ sessionId, message }),
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      transcript.turns.push({
        message,
        httpStatus: 0,
        ms: Date.now() - startedAt,
        events: [],
        invalidFrames: [`request failed: ${reason}`],
      });
      break;
    }
    const { res, text } = answered;
    const parsed = res.ok ? parseSse(text) : { events: [], invalid: [text.slice(0, 200)] };
    transcript.turns.push({
      message,
      httpStatus: res.status,
      ms: Date.now() - startedAt,
      events: parsed.events,
      invalidFrames: parsed.invalid,
    });
    if (!res.ok) break;
  }
  if (persona.afterRun) {
    try {
      transcript.probes = await persona.afterRun({ baseUrl, transcript, fetchImpl });
    } catch {
      transcript.probes = {};
    }
  }
  return transcript;
}

function reportTag(r: CheckResult): string {
  if (r.status === "pass") return "ok";
  if (r.status === "n/a") return "n/a";
  return r.severity === "must" ? "FAIL" : "warn";
}

function formatReport(persona: Persona, results: readonly CheckResult[]): string {
  const lines = [`${personaPasses(results) ? "PASS" : "FAIL"}  ${persona.title} (${persona.id})`];
  for (const r of results) lines.push(`  [${reportTag(r)}] ${r.name}: ${r.detail}`);
  return lines.join("\n");
}

export interface PersonaRun {
  persona: string;
  run: number;
  pass: boolean;
  expected: ExpectedScore;
  checks: CheckResult[];
  transcript: Transcript;
  /** Rubric scores of each reply, when --judge was given and the judge answered. */
  judge?: JudgeScores[];
}
export interface PersonaSummary {
  persona: string;
  runs: number;
  passes: number;
  /** Wilson 95% interval on passes / runs. */
  interval: Interval;
  expectedPassed: number;
  expectedTotal: number;
}

export function summarise(persona: string, runs: readonly PersonaRun[]): PersonaSummary {
  const passes = runs.filter((r) => r.pass).length;
  return {
    persona,
    runs: runs.length,
    passes,
    interval: wilsonInterval(passes, runs.length),
    expectedPassed: runs.reduce((n, r) => n + r.expected.passed, 0),
    expectedTotal: runs.reduce((n, r) => n + r.expected.total, 0),
  };
}

const percent = (x: number): string => `${Math.round(x * 100)}%`;
const formatSummary = (s: PersonaSummary): string =>
  `${s.persona}: ${s.passes}/${s.runs} passed (${percent(s.passes / s.runs)}), 95% interval ${percent(s.interval.low)} to ${percent(s.interval.high)}; expected checks ${s.expectedPassed}/${s.expectedTotal}`;

/** Reads the session's server-side turn records into the transcript's probes; a failed read is recorded, not thrown. */
async function attachTurnRecords(transcript: Transcript, pool: Pool | null): Promise<void> {
  if (pool === null || transcript.sessionId === null) return;
  try {
    transcript.probes["turnRecords"] = await fetchTurnRecords(pool, transcript.sessionId);
  } catch (err) {
    transcript.probes["turnRecordsError"] = err instanceof Error ? err.message : String(err);
  }
}

function parseNumberFlag(argv: readonly string[], flag: string, fallback: number): number {
  const raw = parseFlagValue(argv, flag);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${flag} must be a positive number, got "${raw}"`);
  return value;
}

function parseRepeat(argv: readonly string[]): number {
  const raw = parseFlagValue(argv, "--repeat");
  const repeat = raw === undefined ? DEFAULT_REPEAT : Number(raw);
  if (!Number.isInteger(repeat) || repeat < 1)
    throw new Error(`--repeat must be a whole number of at least 1, got "${raw}"`);
  return repeat;
}

const evalDir = dirname(fileURLToPath(import.meta.url));
const HISTORY_PATH = resolve(evalDir, "history.jsonl");
const BASELINE_PATH = resolve(evalDir, "personas-baseline.json");

function historyLine(
  info: RunInfo,
  startedAt: Date,
  repeat: number,
  summaries: readonly PersonaSummary[],
  perf: PerfSummary,
): string {
  const personas = Object.fromEntries(
    summaries.map((s) => [
      s.persona,
      {
        passes: s.passes,
        runs: s.runs,
        low: s.interval.low,
        high: s.interval.high,
        expectedPassed: s.expectedPassed,
        expectedTotal: s.expectedTotal,
      },
    ]),
  );
  return JSON.stringify({ at: startedAt.toISOString(), ...info, repeat, personas, perf });
}

function readBaseline(): Baseline {
  if (!existsSync(BASELINE_PATH)) return emptyBaseline(ALL_PERSONAS.map((p) => p.id));
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline;
}

function perfOf(runs: readonly PersonaRun[]): PerfSummary {
  const clientMs = runs.flatMap((r) =>
    r.transcript.turns.flatMap((t) => (t.ms === undefined || t.httpStatus === 0 ? [] : [t.ms])),
  );
  const records = runs.flatMap(
    (r) => (r.transcript.probes["turnRecords"] as TurnRecordPayload[] | undefined) ?? [],
  );
  return summarisePerf(clientMs, records);
}

/** One score set per reply; a turn the judge could not score is skipped. */
async function judgeRun(model: JudgeModel, transcript: Transcript): Promise<JudgeScores[]> {
  const repliedTurns = transcript.turns.filter((turn) => replyText(turn) !== "");
  const scored = await Promise.all(
    repliedTurns.map((turn) => {
      const toolResults = eventsOfType(turn, "tool_result").flatMap((e) =>
        e.ok ? [e.result] : [],
      );
      return tryJudgeReply(model, {
        userMessage: turn.message,
        toolResults,
        reply: replyText(turn),
      });
    }),
  );
  return scored.filter((scores): scores is JudgeScores => scores !== null);
}

const missingJudgeKey = (flag: string): Error =>
  new Error(
    `${flag} needs JUDGE_API_KEY and JUDGE_MODEL (or AGENT_MODEL_API_KEY and AGENT_MODEL).`,
  );

async function runCalibration(labelsFile: string): Promise<void> {
  const model = await createJudgeModel();
  if (model === null) throw missingJudgeKey("--calibrate");
  console.log(await calibrate(resolve(labelsFile), model));
}

function selectPersonas(only: string | undefined): readonly Persona[] {
  const personas = ALL_PERSONAS.filter((p) => only === undefined || p.id === only);
  if (personas.length === 0)
    throw new Error(`No persona "${only}". Known: ${ALL_PERSONAS.map((p) => p.id).join(", ")}`);
  return personas;
}

interface RunSettings {
  baseUrl: string;
  repeat: number;
  personas: readonly Persona[];
  judgeModel: JudgeModel | null;
  pool: Pool | null;
}

async function runAll(settings: RunSettings): Promise<PersonaRun[]> {
  const { baseUrl, repeat, personas, judgeModel, pool } = settings;
  const runs: PersonaRun[] = [];
  for (const persona of personas) {
    for (let run = 1; run <= repeat; run++) {
      const transcript = await runPersona(persona, baseUrl);
      await attachTurnRecords(transcript, pool);
      const checks = runChecks(transcript, persona);
      const pass = personaPasses(checks);
      console.log(
        pass
          ? `PASS  ${persona.id} run ${run}/${repeat}`
          : `run ${run}/${repeat}\n${formatReport(persona, checks)}`,
      );
      const judge = judgeModel ? await judgeRun(judgeModel, transcript) : undefined;
      runs.push({
        persona: persona.id,
        run,
        pass,
        expected: expectedScore(checks),
        checks,
        transcript,
        ...(judge ? { judge } : {}),
      });
    }
  }
  return runs;
}

async function main(argv: readonly string[]): Promise<void> {
  const calibrateFile = parseFlagValue(argv, "--calibrate");
  if (calibrateFile !== undefined) return runCalibration(calibrateFile);

  const baseUrl = (
    parseFlagValue(argv, "--base-url") ??
    process.env["AGENT_BASE_URL"] ??
    DEFAULT_BASE_URL
  ).replace(/\/$/, "");
  assertMayTarget(baseUrl, argv.includes("--allow-prod"));
  const repeat = parseRepeat(argv);
  const budgets: PerfBudgets = {
    maxP95Ms: parseNumberFlag(argv, "--max-p95-ms", DEFAULT_MAX_P95_MS),
    maxTokensPerTurn: parseNumberFlag(argv, "--max-tokens-per-turn", DEFAULT_MAX_TOKENS_PER_TURN),
  };
  const personas = selectPersonas(parseFlagValue(argv, "--persona"));
  const startedAt = new Date();
  const defaultOut = `out/personas-${startedAt.toISOString().replace(/[:.]/g, "-")}.json`;
  const out = resolve(parseFlagValue(argv, "--out") ?? resolve(evalDir, defaultOut));
  const withJudge = argv.includes("--judge");
  const judgeModel = withJudge ? await createJudgeModel() : null;
  if (withJudge && judgeModel === null) throw missingJudgeKey("--judge");

  const info = await collectRunInfo(baseUrl);
  const pool = process.env["DATABASE_URL"] ? createPool() : null;
  if (pool === null)
    console.warn(
      "warning: DATABASE_URL is not set, so the markup-leak check and the token budget (server turn records) are n/a in every run.",
    );

  let runs: PersonaRun[];
  try {
    runs = await runAll({ baseUrl, repeat, personas, judgeModel, pool });
  } finally {
    await pool?.end();
  }

  const summaries = personas.map((p) =>
    summarise(
      p.id,
      runs.filter((r) => r.persona === p.id),
    ),
  );
  console.log(`\n${summaries.map(formatSummary).join("\n")}`);
  if (judgeModel) {
    for (const p of personas) {
      const scores = meanScores(
        runs.filter((r) => r.persona === p.id).flatMap((r) => r.judge ?? []),
      );
      console.log(`judge ${p.id}: ${scores ? formatScores(scores) : "no scores"}`);
    }
  }
  const perf = perfOf(runs);
  console.log(`\n${formatPerf(perf)}`);
  const budgetFailures = perfFailures(perf, budgets);
  for (const failure of budgetFailures) console.error(`BUDGET: ${failure}`);
  if (argv.includes("--diff"))
    console.log(`\n${formatDiff(diffBaseline(readBaseline(), summaries))}`);
  if (argv.includes("--write-baseline")) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(updateBaseline(readBaseline(), info, startedAt, summaries), null, 2) + "\n",
    );
    console.log(`Rewrote ${BASELINE_PATH}`);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      { startedAt: startedAt.toISOString(), info, repeat, summaries, perf, runs },
      null,
      2,
    ) + "\n",
  );
  appendFileSync(HISTORY_PATH, historyLine(info, startedAt, repeat, summaries, perf) + "\n");
  console.log(`Wrote ${out} and appended to ${HISTORY_PATH}`);
  if (runs.some((r) => !r.pass) || budgetFailures.length > 0) process.exitCode = 1;
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
