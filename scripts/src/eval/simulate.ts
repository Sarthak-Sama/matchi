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
import { currentPart, inPart, runInParts, sendPart, type Part } from "./simulate/parts.js";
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

function runUnits(
  scoring: FormScoring,
  data: Dataset,
  config: SimConfig,
  noStop: boolean,
  part: Part,
): SimulationResult[] {
  let unit = 0;
  const results: SimulationResult[] = [];
  for (const scenario of data.scenarios) {
    for (let s = 0; s < config.seeds; s++) {
      if (!inPart(part, unit++)) continue;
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
    const part = currentPart();
    if (part) {
      await sendPart(runUnits(scoring, data, config, options.noStop, part));
      return;
    }
    results = await runInParts<SimulationResult>();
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
