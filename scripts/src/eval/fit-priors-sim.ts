// Does fitting the archetype mix and scale priors from labelled sessions help, and does it recover the truth?
//
// A population is drawn whose archetype mix and scale shifts differ from the hand-set priors (it comes
// from the engine's own prior model with TRUE_PRIORS, so the fit is well specified). Training people are
// interviewed by the engine with the hand-set prior, exactly as in production, and each leaves a session.
// The fit reads only those. Held-out people from the same population then get the same interview under
// three priors: hand-set, fitted, and the true ones (the ceiling), with paired bootstrap 95% intervals on
// regret. A second block does the same with the simulator's own people (a different model: the fit is
// misspecified there) to check that fitting does not hurt.
//
// Flags: --train N, --test N (people per layout class and anchor, default 120 / 100), --seed N,
// --bootstrap N, --fit-bootstraps N, --train-questions N (default 6, the product's), --exact N, --fit-only.
import { performance } from "node:perf_hooks";

import {
  ARCHETYPES,
  HAND_SET_PRIORS,
  LAYOUT_CLASSES,
  PARAM_COUNT,
  buildAreaContext,
  createRng,
  samplePrior,
  simulateExactSession,
} from "@tokyo/shared";
import type { FitSession, FittedPriors, LayoutClass, Profile, ProposalStats } from "@tokyo/shared";

import {
  fitPriors,
  meanLogLikelihoodGain,
  type SessionPosteriorInBlock,
} from "../fit-priors/em.js";
import { fitBlocks, fitFromSessions, posteriorsFor } from "../fit-priors/sessions.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { loadFormScoring, type FormScoring } from "./form-scoring.js";
import { runSimulation, type MakeUsers } from "./simulate.js";
import { syntheticDataset, type Dataset } from "./simulate/dataset.js";
import type { HiddenUser } from "./simulate/users.js";
import { bootstrapMeans, interval95, mean } from "./stats.js";

/** The population the validation draws people from: its mix and scales differ from the hand-set priors on purpose. */
const TRUE_PRIORS: FittedPriors = {
  kind: "matchi-fitted-priors",
  version: "true-population",
  fitted: true,
  sessions: 0,
  mix: {
    one_room: [0.15, 0.3, 0.15, 0.05, 0.35],
    mid: [0.05, 0.15, 0.2, 0.2, 0.4],
    large: [0.02, 0.08, 0.25, 0.25, 0.4],
  },
  scaleShift: { affluence: 0.25, appetite: 0.15, timeValue: -0.35 },
};

const LAYOUT_OF_CLASS: Record<LayoutClass, string> = {
  one_room: "1K",
  mid: "1LDK",
  large: "2LDK",
};
/** Monthly budget per class: the synthetic rents are about 2,000 to 5,500 yen per m2, so a 55 m2 flat needs far more than a 24 m2 one. */
const BUDGET_OF_CLASS: Record<LayoutClass, number> = {
  one_room: 100_000,
  mid: 200_000,
  large: 350_000,
};
const HELD_OUT_QUESTIONS = 6;
const EXACT_SESSION_ANSWERS = 7;
const REGRET_TABLE_STEPS = [0, 1, 2, 3, 6];

interface Cell {
  cls: LayoutClass;
  profileLayout: string;
  anchorIdx: number;
}

/** The hidden people to use in a cell; undefined means the simulator's own. */
type Population = (cell: Cell) => MakeUsers | undefined;

interface Study {
  scoring: FormScoring;
  data: Dataset;
  cells: readonly Cell[];
}

interface Options {
  train: number;
  test: number;
  seed: number;
  resamples: number;
  fitBootstraps: number;
  trainQuestions: number;
  exactPerCell: number;
  fitOnly: boolean;
}

function readOptions(argv: readonly string[]): Options {
  const number = (flag: string, fallback: number): number =>
    Number(parseFlagValue(argv, flag) ?? fallback);
  return {
    train: number("--train", 120),
    test: number("--test", 100),
    seed: number("--seed", 20261205),
    resamples: number("--bootstrap", 500),
    fitBootstraps: number("--fit-bootstraps", 10),
    trainQuestions: number("--train-questions", 6),
    exactPerCell: number("--exact", 0),
    fitOnly: argv.includes("--fit-only"),
  };
}

const profileOf = (data: Dataset, cell: Cell): Profile => ({
  ...data.profile,
  layout: cell.profileLayout,
  budget: { value: BUDGET_OF_CLASS[cell.cls], firm: false },
});

const anchorTimesOf = (data: Dataset, cell: Cell) => data.scenarios[cell.anchorIdx]!.anchorTimes;

/** A person drawn from the engine's prior model; the exact sessions need the index of the archetype. */
interface DrawnPerson extends HiddenUser {
  archetypeIndex: number;
}

function drawPeople(
  priors: FittedPriors,
  layoutSqm: number,
  n: number,
  scale: number,
  seed: number,
): DrawnPerson[] {
  const belief = samplePrior(scale, seed, { n, layoutSqm, fitted: priors });
  return Array.from({ length: n }, (_, i) => ({
    archetypeIndex: belief.archetype[i]!,
    theta: Array.from(belief.theta.subarray(i * PARAM_COUNT, (i + 1) * PARAM_COUNT)),
  }));
}

const usersFrom =
  (priors: FittedPriors, layoutSqm: number, n: number): MakeUsers =>
  (scale, seed) =>
    drawPeople(priors, layoutSqm, n, scale, seed);

interface CollectRun {
  people: number;
  seed: number;
  population: Population;
  questions?: number;
  noStop?: boolean;
}

function collectSessions(study: Study, run: CollectRun): FitSession[] {
  const { scoring, data, cells } = study;
  const sessions: FitSession[] = [];
  cells.forEach((cell, c) => {
    const profile = profileOf(data, cell);
    const anchorTimes = anchorTimesOf(data, cell);
    const makeUsers = run.population(cell);
    runSimulation(scoring, {
      areas: data.areas,
      params: data.params,
      anchorTimes,
      profile,
      people: run.people,
      questions: run.questions ?? HELD_OUT_QUESTIONS,
      noStop: run.noStop ?? false,
      seed: run.seed + c,
      ...(makeUsers ? { makeUsers } : {}),
      collect: (s) =>
        sessions.push({
          profile,
          evidence: s.evidence,
          shortlist: s.shortlist,
          finalPick: s.finalPick,
          anchorTimes,
        }),
    });
  });
  return sessions;
}

interface HeldOutRun {
  people: number;
  seed: number;
  population: Population;
  priors: FittedPriors | undefined;
}

/** Held-out regret by number of questions, one array per person, for the same people under one prior. */
function heldOutRegret(study: Study, run: HeldOutRun): number[][] {
  const { scoring, data, cells } = study;
  const results = cells.map((cell, c) => {
    const makeUsers = run.population(cell);
    return runSimulation(scoring, {
      areas: data.areas,
      params: { ...data.params, fittedPriors: run.priors },
      anchorTimes: anchorTimesOf(data, cell),
      profile: profileOf(data, cell),
      people: run.people,
      questions: HELD_OUT_QUESTIONS,
      seed: run.seed + c,
      ...(makeUsers ? { makeUsers } : {}),
    });
  });
  return Array.from({ length: HELD_OUT_QUESTIONS + 1 }, (_, q) =>
    results.flatMap((r) => r.agentRegret[q]!),
  );
}

const yen = (x: number): string => Math.round(x).toLocaleString("en-US");
const l1 = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, x, i) => sum + Math.abs(x - b[i]!), 0);
const percentColumns = (xs: readonly number[]): string =>
  xs.map((x) => (100 * x).toFixed(0).padStart(3)).join(" ");

interface RegretVariant {
  name: string;
  regret: number[][];
}

/** The first variant is the hand-set prior the others are compared with. */
function printRegretTable(
  label: string,
  variants: readonly RegretVariant[],
  seed: number,
  resamples: number,
): void {
  const handSet = variants[0]!;
  console.log(
    `\n${label}: mean regret, yen per month, after q questions (paired bootstrap 95% CI of the difference from hand-set; positive = less regret)`,
  );
  const resampled = bootstrapMeans(
    variants.flatMap((v) => v.regret),
    seed,
    resamples,
  );
  const questionColumns = handSet.regret.length;
  for (const q of REGRET_TABLE_STEPS) {
    const cells = variants.map((variant, v) => {
      const meanRegret = mean(variant.regret[q]!);
      const name = `${variant.name} ${yen(meanRegret).padStart(7)}`;
      if (v === 0) return name;
      const differences = resampled.map((r) => r[q]! - r[v * questionColumns + q]!);
      const interval = interval95(differences);
      const gain = yen(mean(handSet.regret[q]!) - meanRegret).padStart(5);
      return `${name} (less regret by ${gain} [${yen(interval.low)}, ${yen(interval.high)}])`;
    });
    console.log(`  q=${q}  n=${handSet.regret[q]!.length}  ${cells.join("   ")}`);
  }
}

const spread = (values: readonly number[]): number => {
  const centre = mean(values);
  return Math.sqrt(mean(values.map((x) => (x - centre) ** 2)));
};

/** Prints the fitted mix and shifts against the truth, with a bootstrap over sessions for the spread. */
function printRecovery(
  stats: readonly ProposalStats[],
  posteriors: readonly SessionPosteriorInBlock[],
  fit: FittedPriors,
  options: Options,
): void {
  const rng = createRng(options.seed);
  const refits = Array.from(
    { length: options.fitBootstraps },
    () =>
      fitPriors(
        stats,
        posteriors.map(() => posteriors[rng.int(posteriors.length)]!),
      ).priors,
  );
  console.log("\nArchetype mix recovery, percent, order: " + ARCHETYPES.join(", "));
  for (const cls of LAYOUT_CLASSES) {
    const sd = ARCHETYPES.map((_, k) => spread(refits.map((b) => b.mix[cls][k]!)));
    const handSetError = l1(HAND_SET_PRIORS.mix[cls], TRUE_PRIORS.mix[cls]).toFixed(2);
    const fittedError = l1(fit.mix[cls], TRUE_PRIORS.mix[cls]).toFixed(2);
    console.log(
      `  ${cls.padEnd(9)} hand-set ${percentColumns(HAND_SET_PRIORS.mix[cls])} | true ${percentColumns(TRUE_PRIORS.mix[cls])} | fitted ${percentColumns(fit.mix[cls])} (bootstrap sd ${percentColumns(sd)})   L1 to truth: hand-set ${handSetError}, fitted ${fittedError}`,
    );
  }
  console.log("Scale shifts (log of the median; hand-set 0):");
  for (const key of ["affluence", "appetite", "timeValue"] as const) {
    const sd = spread(refits.map((b) => b.scaleShift[key]));
    console.log(
      `  ${key.padEnd(10)} true ${TRUE_PRIORS.scaleShift[key].toFixed(2)}  fitted ${fit.scaleShift[key].toFixed(2)} (bootstrap sd ${sd.toFixed(2)})`,
    );
  }
}

/**
 * Sessions of 7 answers drawn from the engine's own likelihood, so the fit's model is right:
 * this separates "the fit is wrong" from "short, noisy sessions carry little about the population".
 */
function runExactBlock(study: Study, options: Options): FittedPriors {
  const { data, cells } = study;
  const exact: FitSession[] = [];
  cells.forEach((cell, c) => {
    const profile = profileOf(data, cell);
    const anchorTimes = anchorTimesOf(data, cell);
    const { scale } = buildAreaContext(data.areas, data.params, profile, anchorTimes);
    const layoutSqm = data.params.layoutAreaSqm[LAYOUT_OF_CLASS[cell.cls]]!;
    const people = drawPeople(
      TRUE_PRIORS,
      layoutSqm,
      options.exactPerCell,
      scale,
      options.seed + 77 + c,
    );
    people.forEach((person, i) => {
      const session = simulateExactSession(
        data.areas,
        data.params,
        { profile, anchorTimes },
        { theta: person.theta, archetype: person.archetypeIndex },
        EXACT_SESSION_ANSWERS,
        options.seed * 7 + c * 100003 + i,
      );
      if (session) exact.push(session);
    });
  });
  const stats = fitBlocks();
  const posteriors = posteriorsFor(data.areas, data.params, exact).filter((p) => p !== null);
  const { priors, report } = fitPriors(stats, posteriors, { version: "validation-exact" });
  console.log(
    `Block 0: model-exact answers. ${exact.length} sessions of ${EXACT_SESSION_ANSWERS} answers each (fitted=${priors.fitted}, iterations ${report.iterations})`,
  );
  printRecovery(stats, posteriors, priors, options);
  console.log("");
  return priors;
}

function printSampleSizeCurve(
  stats: readonly ProposalStats[],
  posteriors: readonly SessionPosteriorInBlock[],
): void {
  console.log(
    "\nSessions used vs error (mean L1 distance of the mix to truth over the 3 classes; hand-set error shown for scale):",
  );
  const meanError = (mix: FittedPriors["mix"]): number =>
    mean(LAYOUT_CLASSES.map((c) => l1(mix[c], TRUE_PRIORS.mix[c])));
  console.log(`  hand-set ${meanError(HAND_SET_PRIORS.mix).toFixed(2)}`);
  for (const n of [100, 200, 400, 800, posteriors.length]) {
    const every = Math.ceil(posteriors.length / n);
    const subset = posteriors.filter((_, i) => i % every === 0).slice(0, n);
    const fitted = fitPriors(stats, subset).priors;
    console.log(
      `  N=${String(subset.length).padStart(5)}  fitted=${String(fitted.fitted).padEnd(5)}  L1 ${meanError(fitted.mix).toFixed(2)}`,
    );
  }
}

function printLikelihoodGain(
  stats: readonly ProposalStats[],
  training: readonly SessionPosteriorInBlock[],
  fresh: readonly SessionPosteriorInBlock[],
  priorsByName: readonly (readonly [string, FittedPriors])[],
): void {
  console.log(
    "\nMean log-likelihood gain per session over the hand-set priors (higher = explains the sessions better):",
  );
  for (const [name, priors] of priorsByName) {
    const trainingGain = meanLogLikelihoodGain(stats, training, priors).toFixed(3);
    const freshGain = meanLogLikelihoodGain(stats, fresh, priors).toFixed(3);
    console.log(`  ${name.padEnd(9)} training ${trainingGain}   fresh ${freshGain}`);
  }
}

/** The true population is the engine's own model with a different mix and scales. */
function runWellSpecifiedBlock(
  study: Study,
  options: Options,
  populations: { training: Population; test: Population },
  fitExact: FittedPriors | undefined,
  startedAt: number,
): FittedPriors {
  const { data, cells } = study;
  const sessions = collectSessions(study, {
    people: options.train,
    seed: options.seed,
    population: populations.training,
    questions: options.trainQuestions,
    noStop: options.trainQuestions > 6,
  });
  const elapsedSeconds = ((performance.now() - startedAt) / 1000).toFixed(0);
  console.log(
    `Block 1: well-specified. ${sessions.length} training sessions (${options.train} people x ${cells.length} class-anchor cells), ${elapsedSeconds}s`,
  );
  const stats = fitBlocks();
  const posteriors = posteriorsFor(data.areas, data.params, sessions).filter((p) => p !== null);
  const ess = posteriors.map((p) => p.ess).sort((a, b) => a - b);
  const evidenceItems = sessions.map((s) => s.evidence.length + (s.finalPick ? 1 : 0));
  console.log(
    `Evidence items per session: mean ${mean(evidenceItems).toFixed(1)}; posterior effective samples (of 3000): median ${Math.round(ess[ess.length >> 1]!)}, p10 ${Math.round(ess[Math.floor(ess.length * 0.1)]!)}`,
  );
  const { priors: fit, report } = fitPriors(stats, posteriors, { version: "validation" });
  console.log(
    `Fit: fitted=${fit.fitted}, sessions used ${fit.sessions}, per class ${JSON.stringify(report.sessionsPerClass)}, iterations ${report.iterations}`,
  );
  printRecovery(stats, posteriors, fit, options);
  printSampleSizeCurve(stats, posteriors);

  const freshSessions = collectSessions(study, {
    people: options.test,
    seed: options.seed + 2000,
    population: populations.test,
  });
  const fresh = posteriorsFor(data.areas, data.params, freshSessions).filter((p) => p !== null);
  const priorsByName: (readonly [string, FittedPriors])[] = [["fitted", fit]];
  if (fitExact) priorsByName.push(["fit-exact", fitExact]);
  priorsByName.push(["true", TRUE_PRIORS]);
  printLikelihoodGain(stats, posteriors, fresh, priorsByName);
  return fit;
}

function printHeldOutTrueRegret(
  study: Study,
  options: Options,
  population: Population,
  fit: FittedPriors,
  fitExact: FittedPriors | undefined,
): void {
  const heldOut = (priors: FittedPriors | undefined): number[][] =>
    heldOutRegret(study, {
      people: options.test,
      seed: options.seed + 1000,
      population,
      priors,
    });
  const variants: RegretVariant[] = [
    { name: "hand-set", regret: heldOut(undefined) },
    { name: "fitted", regret: heldOut(fit) },
  ];
  if (fitExact) variants.push({ name: "fit-exact", regret: heldOut(fitExact) });
  variants.push({ name: "true", regret: heldOut(TRUE_PRIORS) });
  printRegretTable("Held-out, true population", variants, options.seed, options.resamples);
}

/** The simulator's own people come from a different model: the fit is misspecified. */
function runMisspecifiedBlock(study: Study, options: Options): void {
  const oneRoomCells = study.cells.filter((cell) => cell.cls === "one_room");
  const oneRoomStudy = { ...study, cells: oneRoomCells };
  const simulatorPeople: Population = () => undefined;
  const sessions = collectSessions(oneRoomStudy, {
    people: options.train * 3,
    seed: options.seed + 5000,
    population: simulatorPeople,
  });
  const fit = fitFromSessions(study.data.areas, study.data.params, sessions).priors;
  console.log(
    `\nBlock 2: misspecified (the simulator's own people). ${sessions.length} sessions, fitted=${fit.fitted}`,
  );
  const shifts = fit.scaleShift;
  console.log(
    `  one_room mix: hand-set ${percentColumns(HAND_SET_PRIORS.mix.one_room)} -> fitted ${percentColumns(fit.mix.one_room)};  shifts affluence ${shifts.affluence.toFixed(2)}, appetite ${shifts.appetite.toFixed(2)}, timeValue ${shifts.timeValue.toFixed(2)}`,
  );
  const heldOut = (priors: FittedPriors | undefined): number[][] =>
    heldOutRegret(oneRoomStudy, {
      people: options.test * 3,
      seed: options.seed + 9000,
      population: simulatorPeople,
      priors,
    });
  printRegretTable(
    "Held-out, simulator people",
    [
      { name: "hand-set", regret: heldOut(undefined) },
      { name: "fitted", regret: heldOut(fit) },
    ],
    options.seed,
    options.resamples,
  );
}

async function main(argv: readonly string[]): Promise<void> {
  const options = readOptions(argv);
  const scoring = await loadFormScoring();
  const data = syntheticDataset();
  const cells: Cell[] = LAYOUT_CLASSES.flatMap((cls) =>
    data.scenarios.map((_, anchorIdx) => ({ cls, profileLayout: LAYOUT_OF_CLASS[cls], anchorIdx })),
  );
  const study: Study = { scoring, data, cells };
  const truePopulation = (people: number): Population => {
    return (cell) =>
      usersFrom(TRUE_PRIORS, data.params.layoutAreaSqm[LAYOUT_OF_CLASS[cell.cls]]!, people);
  };
  const populations = {
    training: truePopulation(options.train),
    test: truePopulation(options.test),
  };
  const startedAt = performance.now();

  const fitExact = options.exactPerCell > 0 ? runExactBlock(study, options) : undefined;
  const fit = runWellSpecifiedBlock(study, options, populations, fitExact, startedAt);
  if (options.fitOnly) return;

  printHeldOutTrueRegret(study, options, populations.test, fit, fitExact);
  runMisspecifiedBlock(study, options);
  console.log(`\nTotal ${((performance.now() - startedAt) / 1000).toFixed(0)}s`);
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
