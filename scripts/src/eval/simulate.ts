// Simulated users: does asking questions beat the fixed form, and does the engine know how sure it is?
//
// Hidden people come from a model the engine does not use (simulate/users.ts). Each one fills the fixed
// form (simulate/form.ts), scored by the API's own scoring, and is interviewed by the engine, answering the
// question it asks next. After 0..N answers we record true regret in yen per month: the person's best
// feasible area minus the pick, both valued with the hidden person's own parameters. Every recommendation
// is also judged for calibration (simulate/calibration.ts).
//
// Runs over seeds x anchors and reports bootstrap 95% intervals. No model, no network. Real data needs the
// LOCAL database only.
//
// Usage (from the repo root, never through a script that loads .env):
//   npx tsx scripts/src/eval/simulate.ts --synthetic
//   npx tsx scripts/src/eval/simulate.ts --check-baseline        (synthetic; what CI runs)
//   DATABASE_URL=<local tokyo db> npx tsx scripts/src/eval/simulate.ts
// Flags: --synthetic --check-baseline --write-baseline --people N (per seed and anchor)
//        --seeds N --questions N --seed N --anchors ID,ID,ID --out PATH --no-write
//        --no-stop (ignore the engine's stop rule: ask until --questions; the output records forced: true)
//        --priors PATH (run the engine with a priors file, public statistics or a session fit, instead of the hand-set prior)
//        --dump-samples (every person's regret per question count, for paired comparisons between runs)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { readPriorsFile } from "../fit-priors/sessions.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { evalPath } from "./repo.js";
import {
  checkAgainstBaseline,
  collectSimInfo,
  readBaseline,
  writeBaseline,
  type SimBaseline,
} from "./simulate/baseline.js";
import { calibrate } from "./simulate/calibration.js";
import {
  DEFAULT_ANCHOR_STATIONS,
  realDataset,
  syntheticDataset,
  type Dataset,
} from "./simulate/datasets.js";
import { loadFormScoring, type FormScoring } from "./simulate/form.js";
import { compare, pool } from "./simulate/pooling.js";
import { buildOutputJson, printReport } from "./simulate/report.js";
import { runSimulation, type SimConfig, type SimulationResult } from "./simulate/simulation.js";

const DEFAULT_PEOPLE = 60;
const DEFAULT_SEEDS = 5;
const DEFAULT_QUESTIONS = 6;
const DEFAULT_SEED = 20260117;

interface Options {
  config: SimConfig;
  baseline: SimBaseline | undefined;
  synthetic: boolean;
  anchors: string[];
  noStop: boolean;
  priorsPath: string | undefined;
  dumpSamples: boolean;
  noWrite: boolean;
  writeBaseline: boolean;
  outPath: string;
}

function parseOptions(argv: readonly string[]): Options {
  const checkBaseline = argv.includes("--check-baseline");
  const writeBaseline = argv.includes("--write-baseline");
  const noStop = argv.includes("--no-stop");
  if (noStop && (checkBaseline || writeBaseline))
    throw new Error(
      "--no-stop runs a policy the product does not run; it cannot be checked against or recorded as the baseline.",
    );
  const baseline = checkBaseline ? readBaseline() : undefined;
  const config = baseline?.config ?? {
    people: Number(parseFlagValue(argv, "--people") ?? DEFAULT_PEOPLE),
    seeds: Number(parseFlagValue(argv, "--seeds") ?? DEFAULT_SEEDS),
    questions: Number(parseFlagValue(argv, "--questions") ?? DEFAULT_QUESTIONS),
    seed: Number(parseFlagValue(argv, "--seed") ?? DEFAULT_SEED),
  };
  return {
    config,
    baseline,
    synthetic: argv.includes("--synthetic") || checkBaseline,
    anchors: parseFlagValue(argv, "--anchors")?.split(",") ?? DEFAULT_ANCHOR_STATIONS,
    noStop,
    priorsPath: parseFlagValue(argv, "--priors"),
    dumpSamples: argv.includes("--dump-samples"),
    noWrite: argv.includes("--no-write") || checkBaseline,
    writeBaseline,
    outPath: resolve(parseFlagValue(argv, "--out") ?? evalPath("out/simulate.json")),
  };
}

function runAll(
  scoring: FormScoring,
  data: Dataset,
  config: SimConfig,
  noStop: boolean,
): SimulationResult[] {
  const results: SimulationResult[] = [];
  for (const scenario of data.scenarios) {
    for (let s = 0; s < config.seeds; s++) {
      results.push(
        runSimulation(scoring, {
          areas: data.areas,
          params: data.params,
          anchorTimes: scenario.anchorTimes,
          profile: data.profile,
          people: config.people,
          questions: config.questions,
          seed: config.seed + s,
          noStop,
        }),
      );
    }
  }
  return results;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const { config, baseline } = options;
  const scoring = await loadFormScoring();
  const data = options.synthetic ? syntheticDataset() : await realDataset(options.anchors);
  if (options.priorsPath)
    data.params = { ...data.params, fittedPriors: readPriorsFile(options.priorsPath) };
  const startedAt = Date.now();
  let results: SimulationResult[];
  try {
    results = runAll(scoring, data, config, options.noStop);
  } finally {
    await data.close();
  }
  const seconds = (Date.now() - startedAt) / 1000;

  const pooled = pool(results);
  const rows = compare(pooled, config.seed);
  const calibration = calibrate(pooled.calibration);
  const report = { data, config, results, pooled, rows, calibration, seconds };
  printReport(report);

  const last = rows[rows.length - 1]!;
  const measured = { meanRegretAtLastQuestionYen: last.agent.meanYen, ece: calibration.ece };
  const info = collectSimInfo(data.label, options.noStop);
  if (!options.noWrite) {
    mkdirSync(dirname(options.outPath), { recursive: true });
    writeFileSync(
      options.outPath,
      JSON.stringify(buildOutputJson(report, info, options), null, 2) + "\n",
    );
    console.log(`Wrote ${options.outPath}`);
  }
  if (options.writeBaseline) {
    if (data.label !== "synthetic")
      throw new Error(
        "The baseline is recorded in synthetic mode (--synthetic), which is what CI runs.",
      );
    writeBaseline(config, measured, last.form.meanYen, info);
  }
  if (baseline) {
    const verdict = checkAgainstBaseline(measured, baseline);
    console.log(
      verdict.ok
        ? "Baseline check: PASS"
        : `Baseline check: FAIL\n  ${verdict.failures.join("\n  ")}`,
    );
    if (!verdict.ok) process.exitCode = 1;
  }
}

runIfMain(import.meta.url, main, "message-only");
