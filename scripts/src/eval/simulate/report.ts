import { mean, type Interval } from "../../lib/stats.js";
import type { SimInfo } from "./baseline.js";
import type { Calibration } from "./calibration.js";
import type { Dataset } from "./datasets.js";
import type { ComparisonRow, Pooled } from "./pooling.js";
import { SHORTLIST_K, type SimConfig, type SimulationResult } from "./simulation.js";

export interface SimReport {
  data: Dataset;
  config: SimConfig;
  results: readonly SimulationResult[];
  pooled: Pooled;
  rows: readonly ComparisonRow[];
  calibration: Calibration;
  seconds: number;
}

export const yen = (x: number): string => Math.round(x).toLocaleString("en-US");
const ci = (i: Interval): string => `[${yen(i.low)}, ${yen(i.high)}]`;

function formatComparison(rows: readonly ComparisonRow[]): string {
  const lines = [
    "questions        agent mean [95% CI]            form mean [95% CI]        form minus agent [95% CI]",
  ];
  for (const r of rows) {
    const cell = (c: { meanYen: number; ci: Interval }, width: number): string =>
      `${yen(c.meanYen)} ${ci(c.ci)}`.padEnd(width);
    lines.push(
      `${String(r.questions).padStart(9)}    ${cell(r.agent, 28)} ${cell(r.form, 28)} ${cell(r.gap, 28)}`,
    );
  }
  return lines.join("\n");
}

function formatCalibration(cal: Calibration): string {
  const pct = (x: number): string =>
    Number.isNaN(x) ? "    -" : `${(100 * x).toFixed(1)}%`.padStart(6);
  const lines = [
    `Reliability of pBest (top pick of ${cal.samples} recommendations), ECE ${cal.ece.toFixed(4)}`,
    "pBest bin       n   mean pBest   top pick truly best",
  ];
  for (const b of cal.pBestBins)
    lines.push(
      `${b.from.toFixed(1)}-${b.to.toFixed(1)}  ${String(b.n).padStart(7)}   ${pct(b.meanPBest)}       ${pct(b.hitRate)}`,
    );
  lines.push(
    "",
    "Reported risk (deciles) vs realised shortlist regret, yen/mo",
    "decile       n   mean risk   realised regret",
  );
  cal.riskBins.forEach((b, i) =>
    lines.push(
      `${String(i + 1).padStart(6)}  ${String(b.n).padStart(6)}  ${yen(b.meanRiskYen).padStart(9)}   ${yen(b.meanRealisedRegretYen).padStart(10)}`,
    ),
  );
  return lines.join("\n");
}

const total = (
  results: readonly SimulationResult[],
  pick: (r: SimulationResult) => number,
): number => results.reduce((s, r) => s + pick(r), 0);

export function printReport(report: SimReport): void {
  const { data, config, results, pooled, rows, calibration, seconds } = report;
  const first = results[0]!;
  console.log(
    `Simulated users: ${pooled.people} hidden people (${config.people} per seed and anchor, ${config.seeds} seeds x ${data.scenarios.length} anchors), data = ${data.label}, ${first.areas} areas (${first.feasibleAreas} feasible)`,
  );
  console.log(`Anchors: ${data.anchorDescription}`);
  console.log(
    `Limits: ${data.profile.layout}, budget ${data.profile.budget?.value} soft, commute cap ${data.profile.commuteCap?.value} min firm. Scale ${Math.round(first.scaleYen)} yen.`,
  );
  console.log(formatComparison(rows));
  console.log(
    `Regret = hidden person's value of their true best feasible area minus their value of the pick, yen per month. The form's regret does not depend on questions.`,
  );
  console.log(
    `Questions asked per person: mean ${mean(pooled.questionsAsked).toFixed(2)}; interviews ended by ${JSON.stringify(pooled.stopReasons)}`,
  );
  const infoShare = pooled.informationShare.map(mean);
  console.log(
    `Mean informationShare: ${infoShare.map((x, q) => `q${q} ${x.toFixed(3)}`).join(", ")}`,
  );
  console.log(formatCalibration(calibration));
  console.log(
    `Skipped people: ${total(results, (r) => r.skippedPeople)}; carried forward: ${total(results, (r) => r.carriedForward)}; observe errors: ${total(results, (r) => r.observeErrors)}; run time ${seconds.toFixed(1)}s`,
  );
}

interface OutputOptions {
  noStop: boolean;
  priorsPath: string | undefined;
  dumpSamples: boolean;
}

export function buildOutputJson(report: SimReport, info: SimInfo, options: OutputOptions) {
  const { data, config, results, pooled, rows, calibration, seconds } = report;
  const samples = options.dumpSamples
    ? {
        regretSamples: pooled.agentRegret.map((column) => column.map((x) => Math.round(x))),
        formRegretSamples: pooled.formRegret.map((x) => Math.round(x)),
      }
    : {};
  return {
    kind: "matchi-eval-simulate",
    info,
    forced: options.noStop,
    data: data.label,
    anchor: data.anchorDescription,
    profile: data.profile,
    config: { ...config, shortlistSize: SHORTLIST_K, peopleTotal: pooled.people },
    scaleYen: results[0]!.scaleYen,
    skippedPeople: total(results, (r) => r.skippedPeople),
    carriedForward: total(results, (r) => r.carriedForward),
    observeErrors: total(results, (r) => r.observeErrors),
    questionsAskedMean: mean(pooled.questionsAsked),
    informationShareMeanByQuestions: pooled.informationShare.map(mean),
    stopReasons: pooled.stopReasons,
    regretByQuestions: rows,
    priors: options.priorsPath ?? "hand-set",
    ...samples,
    calibration,
    runSeconds: seconds,
    note: "Hidden people come from a different model than the engine prior; real people are still not modelled by this.",
  };
}
