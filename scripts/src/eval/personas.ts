import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { createPool } from "../lib/db.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import {
  diffBaseline,
  emptyBaseline,
  formatDiff,
  updateBaseline,
  type PersonaBaseline,
} from "./personas/baseline.js";
import { ALL_PERSONAS, HOME_PERSONAS, type Persona } from "./personas/definitions.js";
import {
  calibrateJudge,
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
import {
  formatReport,
  formatSummary,
  personaPasses,
  runChecks,
  expectedScore,
  summarisePersona,
  type PersonaRun,
  type PersonaSummary,
} from "./personas/results.js";
import { assertMayTarget, collectRunInfo, type RunInfo } from "./personas/run-info.js";
import { attachTurnRecords, runPersona } from "./personas/runner.js";
import { homesAreOff, mostYen, notSetUp, spentYen } from "./personas/spending.js";
import { eventsOfType, replyText, type Transcript } from "./personas/transcript.js";
import { evalPath } from "./repo.js";

const DEFAULT_BASE_URL = "http://localhost:4000";
const DEFAULT_REPEAT = 5;
const HISTORY_PATH = evalPath("history.jsonl");
const BASELINE_PATH = evalPath("personas-baseline.json");

interface Options {
  baseUrl: string;
  repeat: number;
  homes: boolean;
  // Infinity without --max-yen.
  maxYen: number;
  budgets: PerfBudgets;
  personas: readonly Persona[];
  out: string;
  judge: boolean;
  diff: boolean;
  writeBaseline: boolean;
}

function parseNumberFlag(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${name} must be a positive number, got "${raw}"`);
  return value;
}

function parseRepeat(raw: string | undefined): number {
  const repeat = raw === undefined ? DEFAULT_REPEAT : Number(raw);
  if (!Number.isInteger(repeat) || repeat < 1)
    throw new Error(`--repeat must be a whole number of at least 1, got "${raw}"`);
  return repeat;
}

function parseOptions(argv: readonly string[], startedAt: Date): Options {
  const baseUrl = (
    parseFlagValue(argv, "--base-url") ??
    process.env["AGENT_BASE_URL"] ??
    DEFAULT_BASE_URL
  ).replace(/\/$/, "");
  assertMayTarget(baseUrl, argv.includes("--allow-prod"));
  const repeat = parseRepeat(parseFlagValue(argv, "--repeat"));
  const budgets: PerfBudgets = {
    maxP95Ms: parseNumberFlag(
      "--max-p95-ms",
      parseFlagValue(argv, "--max-p95-ms"),
      DEFAULT_MAX_P95_MS,
    ),
    maxTokensPerTurn: parseNumberFlag(
      "--max-tokens-per-turn",
      parseFlagValue(argv, "--max-tokens-per-turn"),
      DEFAULT_MAX_TOKENS_PER_TURN,
    ),
  };
  const only = parseFlagValue(argv, "--persona");
  const homes = argv.includes("--homes");
  const known = homes ? HOME_PERSONAS : ALL_PERSONAS;
  const wanted = only?.split(",");
  const personas = known.filter((p) => wanted === undefined || wanted.includes(p.id));
  if (personas.length === 0)
    throw new Error(`No persona "${only}". Known: ${known.map((p) => p.id).join(", ")}`);
  const out = resolve(
    parseFlagValue(argv, "--out") ??
      evalPath(`out/personas-${startedAt.toISOString().replace(/[:.]/g, "-")}.json`),
  );
  return {
    baseUrl,
    repeat,
    homes,
    maxYen: parseNumberFlag("--max-yen", parseFlagValue(argv, "--max-yen"), Infinity),
    budgets,
    personas,
    out,
    judge: argv.includes("--judge"),
    diff: argv.includes("--diff"),
    writeBaseline: argv.includes("--write-baseline"),
  };
}

async function requireJudgeModel(flag: string): Promise<JudgeModel> {
  const model = await createJudgeModel();
  if (model === null)
    throw new Error(
      `${flag} needs JUDGE_API_KEY and JUDGE_MODEL (or AGENT_MODEL_API_KEY and AGENT_MODEL).`,
    );
  return model;
}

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

async function runAllPersonas(
  options: Options,
  judgeModel: JudgeModel | null,
): Promise<{ runs: PersonaRun[]; yen: number; skipped: string | null }> {
  const pool = process.env["DATABASE_URL"] ? createPool() : null;
  if (pool === null)
    console.warn(
      "warning: DATABASE_URL is not set, so the markup-leak check and the token budget (server turn records) are n/a in every run.",
    );
  const runs: PersonaRun[] = [];
  let yen = 0;
  try {
    // Every persona once before any again, so a run that stops early has met the most people.
    for (let run = 1; run <= options.repeat; run++) {
      for (const persona of options.personas) {
        if (yen + mostYen(persona) > options.maxYen) {
          console.warn(
            `Stopped before ${persona.id} ${run}/${options.repeat}: about ¥${yen.toFixed(2)} spent of ¥${options.maxYen}.`,
          );
          return { runs, yen, skipped: null };
        }
        const transcript = await runPersona(persona, options.baseUrl);
        const skipped = notSetUp(transcript);
        if (skipped !== null) return { runs, yen, skipped };
        await attachTurnRecords(transcript, pool);
        yen += spentYen(transcript);
        const checks = runChecks(transcript, persona);
        const pass = personaPasses(checks);
        const progress = `run ${run}/${options.repeat}`;
        console.log(
          pass
            ? `PASS  ${persona.id} ${progress}`
            : `${progress}\n${formatReport(persona, checks)}`,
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
  } finally {
    await pool?.end();
  }
  return { runs, yen, skipped: null };
}

function perfOf(runs: readonly PersonaRun[]): PerfSummary {
  const clientMs = runs.flatMap((r) =>
    r.transcript.turns.flatMap((t) => (t.ms === undefined || t.httpStatus === 0 ? [] : [t.ms])),
  );
  const records = runs.flatMap((r) => r.transcript.probes.turnRecords ?? []);
  return summarisePerf(clientMs, records);
}

function readBaseline(): PersonaBaseline {
  return existsSync(BASELINE_PATH)
    ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as PersonaBaseline)
    : emptyBaseline(ALL_PERSONAS.map((p) => p.id));
}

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

const skip = (why: string): void => console.warn(`::warning::Personas skipped: ${why}.`);

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const calibrateFile = parseFlagValue(argv, "--calibrate");
  if (calibrateFile !== undefined) {
    console.log(
      await calibrateJudge(resolve(calibrateFile), await requireJudgeModel("--calibrate")),
    );
    return;
  }
  const startedAt = new Date();
  const options = parseOptions(argv, startedAt);
  const judgeModel = options.judge ? await requireJudgeModel("--judge") : null;
  const homesOff = options.homes ? await homesAreOff(options.baseUrl) : null;
  if (homesOff !== null) return skip(homesOff);
  const info = await collectRunInfo(options.baseUrl);
  const { runs, yen, skipped } = await runAllPersonas(options, judgeModel);
  if (skipped !== null) return skip(skipped);
  if (runs.length === 0) return skip(`--max-yen ${options.maxYen} pays for no persona`);

  const summaries = options.personas
    .map((p) =>
      summarisePersona(
        p.id,
        runs.filter((r) => r.persona === p.id),
      ),
    )
    .filter(({ runs: played }) => played > 0);
  console.log(`\n${summaries.map(formatSummary).join("\n")}`);
  if (judgeModel) {
    for (const p of options.personas) {
      const mean = meanScores(runs.filter((r) => r.persona === p.id).flatMap((r) => r.judge ?? []));
      console.log(`judge ${p.id}: ${mean ? formatScores(mean) : "no scores"}`);
    }
  }
  const perf = perfOf(runs);
  console.log(`\n${formatPerf(perf)}`);
  console.log(`About ¥${yen.toFixed(2)} spent on replies.`);
  const budgetFailures = perfFailures(perf, options.budgets);
  for (const failure of budgetFailures) console.error(`BUDGET: ${failure}`);
  if (options.diff) console.log(`\n${formatDiff(diffBaseline(readBaseline(), summaries))}`);
  if (options.writeBaseline) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(updateBaseline(readBaseline(), info, startedAt, summaries), null, 2) + "\n",
    );
    console.log(`Rewrote ${BASELINE_PATH}`);
  }
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(
    options.out,
    JSON.stringify(
      { startedAt: startedAt.toISOString(), info, repeat: options.repeat, summaries, perf, runs },
      null,
      2,
    ) + "\n",
  );
  appendFileSync(
    HISTORY_PATH,
    historyLine(info, startedAt, options.repeat, summaries, perf) + "\n",
  );
  console.log(`Wrote ${options.out} and appended to ${HISTORY_PATH}`);
  if (runs.some((r) => !r.pass) || budgetFailures.length > 0) process.exitCode = 1;
}

runIfMain(import.meta.url, main, "message-only");
