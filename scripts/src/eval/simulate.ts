import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildAreaContext, createEngine, createRng, noisyUtilities, quantile } from "@tokyo/shared";
import type {
  AnchorTimes,
  AreaContext,
  AreaFeatures,
  Evidence,
  ModelParams,
  NextQuestion,
  Profile,
  Recommendation,
  Rng,
} from "@tokyo/shared";

import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { readPriorsFile } from "../fit-priors/sessions.js";
import { gitSha, dataRelease } from "./run-stamp.js";
import { loadFormScoring, type FormScoring } from "./form-scoring.js";
import { calibrate, type Calibration, type CalibrationSample } from "./simulate/calibration.js";
import {
  DEFAULT_ANCHOR_STATIONS,
  realDataset,
  syntheticDataset,
  type Dataset,
} from "./simulate/dataset.js";
import { createFormFiller, formCandidates, formTopPick } from "./simulate/form.js";
import {
  acceptsTradeoff,
  asBelief,
  chooseProbit,
  generateUsers,
  type HiddenUser,
} from "./simulate/users.js";
import { bootstrapMeans, interval95, mean, type Interval } from "./stats.js";

const DEFAULT_PEOPLE = 60;
const DEFAULT_SEEDS = 5;
const DEFAULT_QUESTIONS = 6;
const DEFAULT_SEED = 20260117;
const SHORTLIST_K = 5;
const BASELINE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "baseline.json");

const GATE = { regretFactor: 1.1, eceTolerance: 0.03 } as const;

export type MakeUsers = (scale: number, seed: number) => HiddenUser[];

export interface SimulationInput {
  areas: readonly AreaFeatures[];
  params: ModelParams;
  anchorTimes: AnchorTimes;
  profile: Profile;
  people?: number;
  questions?: number;
  seed?: number;
  noStop?: boolean;
  makeUsers?: MakeUsers;
  collect?: (session: SimulatedSession) => void;
}

export interface SimulatedSession {
  person: number;
  evidence: Evidence[];
  shortlist: string[];
  finalPick: string;
}

export interface RegretRow {
  questions: number;
  n: number;
  medianYen: number;
  p90Yen: number;
  meanYen: number;
}

export interface RunSample {
  agentRegret: number[][];
  formRegret: number[];
  informationShare: number[][];
  calibration: CalibrationSample[];
  questionsAsked: number[];
  stopReasons: Record<string, number>;
}

export interface SimulationResult extends RunSample {
  rows: RegretRow[];
  people: number;
  maxQuestions: number;
  seed: number;
  areas: number;
  feasibleAreas: number;
  scaleYen: number;
  skippedPeople: number;
  carriedForward: number;
  observeErrors: number;
}

export function summarise(regretByStep: readonly (readonly number[])[]): RegretRow[] {
  return regretByStep.map((values, questions) => ({
    questions,
    n: values.length,
    medianYen: quantile(values, 0.5),
    p90Yen: quantile(values, 0.9),
    meanYen: mean(values),
  }));
}

const monthlyHours = (minutes: number, tripsPerWeek: number): number =>
  (52 / 12) * tripsPerWeek * ((2 * minutes) / 60);

interface InterviewEnv {
  ctx: AreaContext;
  profile: Profile;
  value: (a: number) => number;
  user: HiddenUser;
  rng: Rng;
  loggedEvidence: () => readonly Evidence[];
}

interface Answer {
  evidence: Evidence;
  retracts?: string;
}

function disagreement(e: Evidence, worth: (id: string) => number): number {
  switch (e.type) {
    case "pick_from_set":
      return Math.max(...e.set.map(worth)) - worth(e.chosen);
    case "prefer_area":
      return worth(e.b) - worth(e.a);
    default:
      return 0;
  }
}

function answerQuestion(q: NextQuestion, env: InterviewEnv): Answer | null {
  const { ctx, value, rng } = env;
  const worth = (id: string): number => value(ctx.index.get(id)!);
  const tap = { strength: "normal", source: "tap" } as const;
  switch (q.kind) {
    case "pick_from_shortlist": {
      const chosen = q.set[chooseProbit(q.set.map(worth), ctx.scale, rng)]!;
      return { evidence: { ...tap, type: "pick_from_set", set: q.set, chosen } };
    }
    case "pair": {
      const prefersA = chooseProbit([worth(q.a), worth(q.b)], ctx.scale, rng) === 0;
      const [a, b] = prefersA ? [q.a, q.b] : [q.b, q.a];
      return { evidence: { ...tap, type: "prefer_area", a, b } };
    }
    case "time_tradeoff": {
      const trips = env.profile.anchors[0]!.tripsPerWeek;
      const hoursSaved = monthlyHours(q.minutes, trips);
      const accept = acceptsTradeoff(env.user, q.yen, hoursSaved, ctx.scale, rng);
      return {
        evidence: { ...tap, type: "time_tradeoff", yen: q.yen, minutes: q.minutes, accept },
      };
    }
    case "clarify_conflict": {
      // The answer that disagrees most with the person's own truth is kept, but only as weak evidence.
      const conflicting = env
        .loggedEvidence()
        .filter((e) => e.id === q.itemId || e.id === q.conflictsWith);
      const worst = conflicting.sort((x, y) => disagreement(y, worth) - disagreement(x, worth))[0];
      if (worst === undefined || worst.id === undefined) return null;
      const { id, ...withoutId } = worst;
      return { evidence: { ...withoutId, strength: "weak" }, retracts: id };
    }
    case "profile_fact":
      return null;
  }
}

export function runSimulation(scoring: FormScoring, input: SimulationInput): SimulationResult {
  const people = input.people ?? DEFAULT_PEOPLE;
  const maxQ = input.questions ?? DEFAULT_QUESTIONS;
  const seed = input.seed ?? DEFAULT_SEED;
  const areas = [...input.areas];

  const engine = createEngine(areas, input.params, seed);
  const pr = engine.setProfile(input.profile, input.anchorTimes);
  const profile = engine.snapshot().profile;
  const ctx = buildAreaContext(areas, input.params, profile, input.anchorTimes);
  const hiddenSeed = (seed ^ 0x5bd1e995) >>> 0;
  const users = input.makeUsers
    ? input.makeUsers(ctx.scale, hiddenSeed)
    : generateUsers(people, hiddenSeed);
  const pickRng = createRng((seed ^ 0x9e3779b1) >>> 0);
  const feasibleIdx = Array.from(ctx.feasible.keys()).filter((a) => ctx.feasible[a]);
  const truth = noisyUtilities(asBelief(users, ctx.scale), ctx, profile, hiddenSeed, feasibleIdx);
  const column = new Map(feasibleIdx.map((a, c) => [a, c]));
  const nA = ctx.areas.length;
  const rng = createRng((seed ^ 0x2545f491) >>> 0);

  const filler = createFormFiller(users);
  const candidates = formCandidates(ctx, profile.layout ?? "1K");
  const monthlyBudgetYen = profile.budget?.value ?? ctx.scale;
  const maxCommuteMinutes = profile.commuteCap?.value ?? profile.anchors[0]?.cap?.value ?? 180;

  const sample: RunSample = {
    agentRegret: Array.from({ length: maxQ + 1 }, () => []),
    formRegret: [],
    informationShare: Array.from({ length: maxQ + 1 }, () => []),
    calibration: [],
    questionsAsked: [],
    stopReasons: {},
  };
  let skipped = 0;
  let carried = 0;
  let observeErrors = 0;

  for (let p = 0; p < people; p++) {
    const value = (a: number): number => truth.u[p * feasibleIdx.length + column.get(a)!]!;
    let best = -Infinity;
    for (const a of feasibleIdx) if (value(a) > best) best = value(a);
    const formPick = formTopPick(scoring, candidates, {
      monthlyBudgetYen,
      maxCommuteMinutes,
      preferences: filler.preferences(users[p]!),
    });
    if (!Number.isFinite(best) || formPick === null) {
      skipped++;
      continue;
    }

    for (const e of engine.snapshot().evidence) if (e.id) engine.removeEvidence(e.id);

    const env: InterviewEnv = {
      ctx,
      profile,
      value,
      user: users[p]!,
      rng,
      loggedEvidence: () => engine.snapshot().evidence,
    };
    const regrets: number[] = [];
    const shares: number[] = [];
    const judged: CalibrationSample[] = [];
    let rec: Recommendation | undefined;
    for (let q = 0; q <= maxQ; q++) {
      rec = engine.recommend(SHORTLIST_K);
      const top = rec.shortlist[0];
      if (top === undefined) break;
      regrets.push(Math.max(0, best - value(ctx.index.get(top.localityId)!)));
      shares.push(rec.informationShare);
      const shortlistBest = Math.max(
        ...rec.shortlist.map((s) => value(ctx.index.get(s.localityId)!)),
      );
      judged.push({
        pBest: top.pBest,
        topIsBest: value(ctx.index.get(top.localityId)!) >= best,
        riskYen: rec.riskYen,
        realisedRegretYen: Math.max(0, best - shortlistBest),
      });
      if (q === maxQ) break;
      const question = rec.shouldStop && !input.noStop ? null : rec.nextQuestion;
      const answer = question === null ? null : answerQuestion(question, env);
      if (answer === null) {
        carried += maxQ - q;
        break;
      }
      if (answer.retracts !== undefined) engine.removeEvidence(answer.retracts);
      if (!engine.observe(answer.evidence).ok) observeErrors++;
    }
    if (rec === undefined || regrets.length === 0) {
      skipped++;
      continue;
    }
    while (regrets.length <= maxQ) regrets.push(regrets[regrets.length - 1]!);
    while (shares.length <= maxQ) shares.push(shares[shares.length - 1]!);
    regrets.forEach((r, q) => sample.agentRegret[q]!.push(r));
    shares.forEach((x, q) => sample.informationShare[q]!.push(x));
    if (input.collect && rec.shortlist.length >= 2) {
      const chosen = chooseProbit(
        rec.shortlist.map((x) => value(ctx.index.get(x.localityId)!)),
        ctx.scale,
        pickRng,
      );
      input.collect({
        person: p,
        evidence: engine.snapshot().evidence as Evidence[],
        shortlist: rec.shortlist.map((x) => x.localityId),
        finalPick: rec.shortlist[chosen]!.localityId,
      });
    }
    const formValue = value(ctx.index.get(formPick)!);
    sample.formRegret.push(Math.max(0, best - formValue));
    sample.calibration.push(...judged);
    sample.questionsAsked.push(judged.length - 1);
    const reason = rec.stopReason ?? "none";
    sample.stopReasons[reason] = (sample.stopReasons[reason] ?? 0) + 1;
  }

  return {
    ...sample,
    rows: summarise(sample.agentRegret),
    people,
    maxQuestions: maxQ,
    seed,
    areas: nA,
    feasibleAreas: pr.feasibleCount,
    scaleYen: ctx.scale,
    skippedPeople: skipped,
    carriedForward: carried,
    observeErrors,
  };
}

export interface ComparisonRow {
  questions: number;
  agent: { meanYen: number; ci: Interval };
  form: { meanYen: number; ci: Interval };
  gap: { meanYen: number; ci: Interval };
}

export interface Pooled extends RunSample {
  runs: number;
  people: number;
}

export function pool(results: readonly SimulationResult[]): Pooled {
  const maxQ = results[0]!.maxQuestions;
  const stopReasons: Record<string, number> = {};
  for (const r of results)
    for (const [k, v] of Object.entries(r.stopReasons)) stopReasons[k] = (stopReasons[k] ?? 0) + v;
  return {
    runs: results.length,
    people: results.reduce((s, r) => s + r.formRegret.length, 0),
    agentRegret: Array.from({ length: maxQ + 1 }, (_, q) =>
      results.flatMap((r) => r.agentRegret[q]!),
    ),
    formRegret: results.flatMap((r) => r.formRegret),
    informationShare: Array.from({ length: maxQ + 1 }, (_, q) =>
      results.flatMap((r) => r.informationShare[q]!),
    ),
    calibration: results.flatMap((r) => r.calibration),
    questionsAsked: results.flatMap((r) => r.questionsAsked),
    stopReasons,
  };
}

export function compare(pooled: Pooled, seed: number): ComparisonRow[] {
  const columns = [...pooled.agentRegret, pooled.formRegret];
  const formColumn = columns.length - 1;
  const resamples = bootstrapMeans(columns, seed);
  const spread = (value: (means: number[]) => number): Interval => interval95(resamples.map(value));
  return pooled.agentRegret.map((agent, q) => ({
    questions: q,
    agent: { meanYen: mean(agent), ci: spread((m) => m[q]!) },
    form: { meanYen: mean(pooled.formRegret), ci: spread((m) => m[formColumn]!) },
    gap: {
      meanYen: mean(pooled.formRegret) - mean(agent),
      ci: spread((m) => m[formColumn]! - m[q]!),
    },
  }));
}

const yen = (x: number): string => Math.round(x).toLocaleString("en-US");
const ci = (i: Interval): string => `[${yen(i.low)}, ${yen(i.high)}]`;

export function formatTable(result: SimulationResult): string {
  const col = (x: number): string => yen(x).padStart(10);
  const lines = ["questions  people    median yen/mo     p90 yen/mo    mean yen/mo"];
  for (const r of result.rows) {
    lines.push(
      `${String(r.questions).padStart(9)}  ${String(r.n).padStart(6)}  ${col(r.medianYen)}     ${col(r.p90Yen)}    ${col(r.meanYen)}`,
    );
  }
  return lines.join("\n");
}

export function formatComparison(rows: readonly ComparisonRow[]): string {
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

export interface SimInfo {
  gitSha: string;
  dataRelease: string;
  timestamp: string;
  data: Dataset["label"];
  forced: boolean;
}

function collectSimInfo(data: Dataset["label"], forced: boolean): SimInfo {
  return {
    gitSha: gitSha(),
    dataRelease: dataRelease(),
    timestamp: new Date().toISOString(),
    data,
    forced,
  };
}

export interface Baseline {
  kind: "matchi-eval-baseline";
  data: "synthetic";
  config: { people: number; seeds: number; questions: number; seed: number };
  meanRegretAtLastQuestionYen: number;
  ece: number;
  formMeanRegretYen: number;
  info?: SimInfo;
  gate: { regretFactor: number; eceTolerance: number; note: string };
}

export interface Verdict {
  ok: boolean;
  failures: string[];
}

function checkAgainstBaseline(
  current: { meanRegretAtLastQuestionYen: number; ece: number },
  baseline: Baseline,
): Verdict {
  const failures: string[] = [];
  const regretLimit = baseline.meanRegretAtLastQuestionYen * baseline.gate.regretFactor;
  if (!(current.meanRegretAtLastQuestionYen <= regretLimit)) {
    failures.push(
      `mean regret after the last question ${yen(current.meanRegretAtLastQuestionYen)} yen/mo exceeds ${yen(regretLimit)} (baseline ${yen(baseline.meanRegretAtLastQuestionYen)} x ${baseline.gate.regretFactor})`,
    );
  }
  const eceLimit = baseline.ece + baseline.gate.eceTolerance;
  if (!(current.ece <= eceLimit)) {
    failures.push(
      `ECE ${current.ece.toFixed(4)} exceeds ${eceLimit.toFixed(4)} (baseline ${baseline.ece.toFixed(4)} + ${baseline.gate.eceTolerance})`,
    );
  }
  return { ok: failures.length === 0, failures };
}

function runAll(
  scoring: FormScoring,
  data: Dataset,
  config: Baseline["config"],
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

function readConfig(argv: readonly string[], baseline: Baseline | undefined): Baseline["config"] {
  if (baseline) return baseline.config;
  return {
    people: Number(parseFlagValue(argv, "--people") ?? DEFAULT_PEOPLE),
    seeds: Number(parseFlagValue(argv, "--seeds") ?? DEFAULT_SEEDS),
    questions: Number(parseFlagValue(argv, "--questions") ?? DEFAULT_QUESTIONS),
    seed: Number(parseFlagValue(argv, "--seed") ?? DEFAULT_SEED),
  };
}

async function main(argv: readonly string[]): Promise<void> {
  const checkBaseline = argv.includes("--check-baseline");
  const writeBaseline = argv.includes("--write-baseline");
  const noStop = argv.includes("--no-stop");
  if (noStop && (checkBaseline || writeBaseline)) {
    throw new Error(
      "--no-stop runs a policy the product does not run; it cannot be checked against or recorded as the baseline.",
    );
  }
  const synthetic = argv.includes("--synthetic") || checkBaseline;
  const baseline = checkBaseline
    ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline)
    : undefined;
  const config = readConfig(argv, baseline);
  const anchors = parseFlagValue(argv, "--anchors")?.split(",") ?? DEFAULT_ANCHOR_STATIONS;
  const here = dirname(fileURLToPath(import.meta.url));
  const outPath = resolve(parseFlagValue(argv, "--out") ?? resolve(here, "out/simulate.json"));

  const scoring = await loadFormScoring();
  const data = synthetic ? syntheticDataset() : await realDataset(anchors);
  const priorsPath = parseFlagValue(argv, "--priors");
  if (priorsPath) data.params = { ...data.params, fittedPriors: readPriorsFile(priorsPath) };
  const startedAt = Date.now();
  const results = runAll(scoring, data, config, noStop);
  const seconds = (Date.now() - startedAt) / 1000;
  await data.close();

  const pooled = pool(results);
  const rows = compare(pooled, config.seed);
  const calibration = calibrate(pooled.calibration);
  const last = rows[rows.length - 1]!;
  const sum = (pick: (r: SimulationResult) => number): number =>
    results.reduce((total, r) => total + pick(r), 0);
  const first = results[0]!;
  const infoShare = pooled.informationShare.map(mean);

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
  console.log(
    `Mean informationShare: ${infoShare.map((x, q) => `q${q} ${x.toFixed(3)}`).join(", ")}`,
  );
  console.log(formatCalibration(calibration));
  console.log(
    `Skipped people: ${sum((r) => r.skippedPeople)}; carried forward: ${sum((r) => r.carriedForward)}; observe errors: ${sum((r) => r.observeErrors)}; run time ${seconds.toFixed(1)}s`,
  );

  const current = { meanRegretAtLastQuestionYen: last.agent.meanYen, ece: calibration.ece };
  const info = collectSimInfo(data.label, noStop);
  const samples = argv.includes("--dump-samples")
    ? {
        regretSamples: pooled.agentRegret.map((column) => column.map((x) => Math.round(x))),
        formRegretSamples: pooled.formRegret.map((x) => Math.round(x)),
      }
    : {};
  const json = {
    kind: "matchi-eval-simulate",
    info,
    forced: noStop,
    data: data.label,
    anchor: data.anchorDescription,
    profile: data.profile,
    config: { ...config, shortlistSize: SHORTLIST_K, peopleTotal: pooled.people },
    scaleYen: first.scaleYen,
    skippedPeople: sum((r) => r.skippedPeople),
    carriedForward: sum((r) => r.carriedForward),
    observeErrors: sum((r) => r.observeErrors),
    questionsAskedMean: mean(pooled.questionsAsked),
    informationShareMeanByQuestions: infoShare,
    stopReasons: pooled.stopReasons,
    regretByQuestions: rows,
    priors: priorsPath ?? "hand-set",
    ...samples,
    calibration,
    runSeconds: seconds,
    note: "Hidden people come from a different model than the engine prior; real people are still not modelled by this.",
  };
  if (!argv.includes("--no-write") && !checkBaseline) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(json, null, 2) + "\n");
    console.log(`Wrote ${outPath}`);
  }

  if (writeBaseline) {
    if (data.label !== "synthetic") {
      throw new Error(
        "The baseline is recorded in synthetic mode (--synthetic), which is what CI runs.",
      );
    }
    const recorded: Baseline = {
      kind: "matchi-eval-baseline",
      data: "synthetic",
      config,
      ...current,
      formMeanRegretYen: last.form.meanYen,
      info,
      gate: {
        ...GATE,
        note: "CI fails if mean regret after the last question exceeds meanRegretAtLastQuestionYen x regretFactor, or ECE exceeds ece + eceTolerance (absolute). Rerecord with: pnpm eval:sim --synthetic --write-baseline",
      },
    };
    writeFileSync(BASELINE_PATH, JSON.stringify(recorded, null, 2) + "\n");
    console.log(`Wrote ${BASELINE_PATH}`);
  }

  if (baseline) {
    const verdict = checkAgainstBaseline(current, baseline);
    console.log(
      verdict.ok
        ? "Baseline check: PASS"
        : `Baseline check: FAIL\n  ${verdict.failures.join("\n  ")}`,
    );
    if (!verdict.ok) process.exitCode = 1;
  }
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
