// R15 validation: does fitting the archetype mix and scale priors from
// labelled sessions help, and does it recover the truth?
//
// A population is drawn whose archetype mix and scale shifts differ from the
// hand-set priors (it comes from the engine's own prior model with TRUE_PRIORS,
// so the fit is well specified). Training people are interviewed by the engine
// with the hand-set prior, exactly as in production, and each leaves a
// session (profile, evidence, shortlist, final pick). The fit reads only those.
// Held-out people from the same population then get the same interview under
// three priors: hand-set, fitted, and the true ones (the ceiling), with paired
// bootstrap 95% intervals on regret. A second block does the same with the
// simulator's own people (a different model: the fit is misspecified there) to
// check that fitting does not hurt.
//
// Usage (repo root):  npx tsx scripts/src/eval/fit-priors-sim.ts [--train N] [--test N] [--seed N] [--bootstrap N]
//   --train/--test: people per layout class and anchor (default 120 / 100)
//   --train-questions N: questions per training interview (default 6, the product's; more, with the stop rule off, shows what the fit recovers when sessions are informative)
//   --exact N: also fit model-exact sessions (7 answers drawn from the engine's own likelihood), N people per class and anchor
//   --fit-only: skip the held-out regret blocks
import { performance } from 'node:perf_hooks';

import { ARCHETYPES, HAND_SET_PRIORS, LAYOUT_CLASSES, PARAM_COUNT, createRng, samplePrior, simulateExactSession } from '@tokyo/shared';
import type { FitSession, FittedPriors, LayoutClass, ModelParams, ProposalStats } from '@tokyo/shared';

import { fitBlocks, fitFromSessions, posteriorsFor } from '../fit-priors.js';
import { fitPriors, meanLogLikelihoodGain, type SessionPosteriorInBlock } from '../fit-priors/em.js';
import { loadEngine, type EngineModules } from './engine-loader.js';
import { runSimulation, syntheticDataset, type Dataset, type SimulationResult } from './simulate.js';
import { bootstrapMeans, interval95, mean } from './simulate/stats.js';
import type { HiddenUser } from './simulate/users.js';

/** The population the validation draws people from: its mix and scales differ from the hand-set priors on purpose. */
export const TRUE_PRIORS: FittedPriors = {
  kind: 'matchi-fitted-priors',
  version: 'true-population',
  fitted: true,
  sessions: 0,
  mix: {
    one_room: [0.15, 0.3, 0.15, 0.05, 0.35],
    mid: [0.05, 0.15, 0.2, 0.2, 0.4],
    large: [0.02, 0.08, 0.25, 0.25, 0.4],
  },
  scaleShift: { affluence: 0.25, appetite: 0.15, timeValue: -0.35 },
};

const LAYOUT_OF_CLASS: Record<LayoutClass, string> = { one_room: '1K', mid: '1LDK', large: '2LDK' };
/** Monthly budget per class: the synthetic rents are about 2,000 to 5,500 yen per m2, so a 55 m2 flat needs far more than a 24 m2 one. */
const BUDGET_OF_CLASS: Record<LayoutClass, number> = { one_room: 100_000, mid: 200_000, large: 350_000 };
const profileOf = (data: Dataset, cell: Cell) => ({ ...data.profile, layout: cell.profileLayout, budget: { value: BUDGET_OF_CLASS[cell.cls], firm: false } });

const arg = (name: string, argv: readonly string[]): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** People drawn from the engine's prior model under `priors`, for a layout. */
function usersFrom(priors: FittedPriors, layoutSqm: number, n: number) {
  return (scale: number, seed: number): HiddenUser[] => {
    const b = samplePrior(scale, seed, { n, layoutSqm, fitted: priors });
    return Array.from({ length: n }, (_, i) => ({
      archetype: ARCHETYPES[b.archetype[i]!]!,
      incomeYen: 0,
      theta: Array.from(b.theta.subarray(i * PARAM_COUNT, (i + 1) * PARAM_COUNT)),
    }));
  };
}

interface Cell {
  cls: LayoutClass;
  profileLayout: string;
  anchorIdx: number;
}

const withPriors = (params: ModelParams, priors: FittedPriors | undefined): ModelParams => ({ ...params, fittedPriors: priors });

function collectSessions(eng: EngineModules, data: Dataset, cells: readonly Cell[], people: number, seed: number, population: (cell: Cell) => ((scale: number, seed: number) => HiddenUser[]) | undefined, questions = 6, noStop = false): FitSession[] {
  const sessions: FitSession[] = [];
  cells.forEach((cell, c) => {
    const profile = profileOf(data, cell);
    const anchorTimes = data.scenarios[cell.anchorIdx]!.anchorTimes;
    const makeUsers = population(cell);
    runSimulation(eng, {
      areas: data.areas,
      params: data.params,
      anchorTimes,
      profile,
      people,
      questions,
      noStop,
      seed: seed + c,
      ...(makeUsers ? { makeUsers } : {}),
      collect: (s) => sessions.push({ profile, evidence: s.evidence, shortlist: s.shortlist, finalPick: s.finalPick, anchorTimes }),
    });
  });
  return sessions;
}

/** Held-out regret by number of questions, one array per person, for the same people under one prior. */
function heldOut(eng: EngineModules, data: Dataset, cells: readonly Cell[], people: number, seed: number, population: (cell: Cell) => ((scale: number, seed: number) => HiddenUser[]) | undefined, priors: FittedPriors | undefined): number[][] {
  const runs: SimulationResult[] = cells.map((cell, c) =>
    runSimulation(eng, {
      areas: data.areas,
      params: withPriors(data.params, priors),
      anchorTimes: data.scenarios[cell.anchorIdx]!.anchorTimes,
      profile: profileOf(data, cell),
      people,
      questions: 6,
      seed: seed + c,
      ...(population(cell) ? { makeUsers: population(cell)! } : {}),
    }),
  );
  return Array.from({ length: 7 }, (_, q) => runs.flatMap((r) => r.agentRegret[q]!));
}

const yen = (x: number): string => Math.round(x).toLocaleString('en-US');
const l1 = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + Math.abs(x - b[i]!), 0);
const pct = (xs: readonly number[]): string => xs.map((x) => (100 * x).toFixed(0).padStart(3)).join(' ');

function regretTable(label: string, variants: { name: string; regret: number[][] }[], seed: number, resamples: number): void {
  console.log(`\n${label}: mean regret, yen per month, after q questions (paired bootstrap 95% CI of the difference from hand-set; positive = less regret)`);
  const columns = variants.flatMap((v) => v.regret);
  const boot = bootstrapMeans(columns, seed, resamples);
  const Q = variants[0]!.regret.length;
  for (const q of [0, 1, 2, 3, 6]) {
    const cells = variants.map((v, vi) => {
      const m = mean(v.regret[q]!);
      if (vi === 0) return `${v.name} ${yen(m).padStart(7)}`;
      const diff = boot.map((r) => r[q]! - r[vi * Q + q]!);
      const ci = interval95(diff);
      return `${v.name} ${yen(m).padStart(7)} (less regret by ${yen(mean(variants[0]!.regret[q]!) - m).padStart(5)} [${yen(ci.low)}, ${yen(ci.high)}])`;
    });
    console.log(`  q=${q}  n=${variants[0]!.regret[q]!.length}  ${cells.join('   ')}`);
  }
}

/** Prints the fitted mix and shifts against the truth, with a bootstrap over sessions for the spread. */
function recovery(stats: readonly ProposalStats[], posteriors: readonly SessionPosteriorInBlock[], fit: FittedPriors, seed: number, bootstraps: number): void {
  const rng = createRng(seed);
  const boots = Array.from({ length: bootstraps }, () => fitPriors(stats, posteriors.map(() => posteriors[rng.int(posteriors.length)]!)).priors);
  console.log('\nArchetype mix recovery, percent, order: ' + ARCHETYPES.join(', '));
  for (const cls of LAYOUT_CLASSES) {
    const sd = ARCHETYPES.map((_, k) => Math.sqrt(mean(boots.map((b) => (b.mix[cls][k]! - mean(boots.map((x) => x.mix[cls][k]!))) ** 2))));
    console.log(`  ${cls.padEnd(9)} hand-set ${pct(HAND_SET_PRIORS.mix[cls])} | true ${pct(TRUE_PRIORS.mix[cls])} | fitted ${pct(fit.mix[cls])} (bootstrap sd ${pct(sd)})   L1 to truth: hand-set ${l1(HAND_SET_PRIORS.mix[cls], TRUE_PRIORS.mix[cls]).toFixed(2)}, fitted ${l1(fit.mix[cls], TRUE_PRIORS.mix[cls]).toFixed(2)}`);
  }
  console.log('Scale shifts (log of the median; hand-set 0):');
  for (const key of ['affluence', 'appetite', 'timeValue'] as const) {
    const sd = Math.sqrt(mean(boots.map((b) => (b.scaleShift[key] - mean(boots.map((x) => x.scaleShift[key]))) ** 2)));
    console.log(`  ${key.padEnd(10)} true ${TRUE_PRIORS.scaleShift[key].toFixed(2)}  fitted ${fit.scaleShift[key].toFixed(2)} (bootstrap sd ${sd.toFixed(2)})`);
  }
}

export async function main(argv: readonly string[]): Promise<void> {
  const train = Number(arg('--train', argv) ?? 120);
  const test = Number(arg('--test', argv) ?? 100);
  const seed = Number(arg('--seed', argv) ?? 20261205);
  const resamples = Number(arg('--bootstrap', argv) ?? 500);
  const bootstraps = Number(arg('--fit-bootstraps', argv) ?? 10);
  const eng = await loadEngine();
  const data = await syntheticDataset();
  const sqm = (cls: LayoutClass): number => data.params.layoutAreaSqm[LAYOUT_OF_CLASS[cls]]!;
  const cells: Cell[] = LAYOUT_CLASSES.flatMap((cls) => data.scenarios.map((_, anchorIdx) => ({ cls, profileLayout: LAYOUT_OF_CLASS[cls], anchorIdx })));
  const truePopulation = (cell: Cell) => usersFrom(TRUE_PRIORS, sqm(cell.cls), train);
  const t0 = performance.now();

  // ---- Block 0: model-exact answers. Sessions of 7 answers drawn from the engine's own likelihood, so the fit's model is right:
  // this separates "the fit is wrong" from "short, noisy sessions carry little about the population".
  const exactPerCell = Number(arg('--exact', argv) ?? 0);
  let fitExact: FittedPriors | undefined;
  if (exactPerCell > 0) {
    const stats0 = fitBlocks();
    const exact: FitSession[] = [];
    cells.forEach((cell, c) => {
      const profile = profileOf(data, cell);
      const anchorTimes = data.scenarios[cell.anchorIdx]!.anchorTimes;
      const scale = eng.buildAreaContext(data.areas, data.params, profile, anchorTimes).scale;
      const users = usersFrom(TRUE_PRIORS, sqm(cell.cls), exactPerCell)(scale, seed + 77 + c);
      users.forEach((u, i) => {
        const k = ARCHETYPES.indexOf(u.archetype as (typeof ARCHETYPES)[number]);
        const sess = simulateExactSession(data.areas, data.params, { profile, anchorTimes }, { theta: u.theta, archetype: k }, 7, seed * 7 + c * 100003 + i);
        if (sess) exact.push(sess);
      });
    });
    const post0 = posteriorsFor(data.areas, data.params, exact).filter((p) => p !== null);
    const fit0 = fitPriors(stats0, post0, { version: 'validation-exact' }).priors;
    fitExact = fit0;
    console.log(`Block 0: model-exact answers. ${exact.length} sessions of 7 answers each (fitted=${fit0.fitted}, iterations ${(fit0.info as { iterations: number }).iterations})`);
    recovery(stats0, post0, fit0, seed, bootstraps);
    console.log('');
  }

  // ---- Block 1: the true population is the engine's own model with a different mix and scales.
  const trainQuestions = Number(arg('--train-questions', argv) ?? 6);
  const sessions = collectSessions(eng, data, cells, train, seed, truePopulation, trainQuestions, trainQuestions > 6);
  console.log(`Block 1: well-specified. ${sessions.length} training sessions (${train} people x ${cells.length} class-anchor cells), ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  const stats = fitBlocks();
  const posteriors = posteriorsFor(data.areas, data.params, sessions).filter((p) => p !== null);
  const ess = posteriors.map((p) => p.ess).sort((a, b) => a - b);
  console.log(`Evidence items per session: mean ${mean(sessions.map((x) => x.evidence.length + (x.finalPick ? 1 : 0))).toFixed(1)}; posterior effective samples (of 3000): median ${Math.round(ess[ess.length >> 1]!)}, p10 ${Math.round(ess[Math.floor(ess.length * 0.1)]!)}`);
  const fit = fitPriors(stats, posteriors, { version: 'validation' }).priors;
  console.log(`Fit: fitted=${fit.fitted}, sessions used ${fit.sessions}, per class ${JSON.stringify((fit.info as { sessionsPerClass: unknown }).sessionsPerClass)}, iterations ${(fit.info as { iterations: number }).iterations}`);

  recovery(stats, posteriors, fit, seed, bootstraps);

  // Sample-size curve: L1 error of the mix and the gate.
  console.log('\nSessions used vs error (mean L1 distance of the mix to truth over the 3 classes; hand-set error shown for scale):');
  const handErr = mean(LAYOUT_CLASSES.map((c) => l1(HAND_SET_PRIORS.mix[c], TRUE_PRIORS.mix[c])));
  console.log(`  hand-set ${handErr.toFixed(2)}`);
  for (const n of [100, 200, 400, 800, posteriors.length]) {
    const pick = posteriors.filter((_, i) => i % Math.ceil(posteriors.length / n) === 0).slice(0, n);
    const f = fitPriors(stats, pick).priors;
    console.log(`  N=${String(pick.length).padStart(5)}  fitted=${String(f.fitted).padEnd(5)}  L1 ${mean(LAYOUT_CLASSES.map((c) => l1(f.mix[c], TRUE_PRIORS.mix[c]))).toFixed(2)}`);
  }

  // What the fit maximises, on the sessions it saw and on fresh ones (mean log marginal-likelihood gain per session over the hand-set priors).
  const testPopulationSessions = (cell: Cell) => usersFrom(TRUE_PRIORS, sqm(cell.cls), test);
  const freshSessions = collectSessions(eng, data, cells, test, seed + 2000, testPopulationSessions);
  const fresh = posteriorsFor(data.areas, data.params, freshSessions).filter((p) => p !== null);
  console.log('\nMean log-likelihood gain per session over the hand-set priors (higher = explains the sessions better):');
  for (const [name, priors] of [['fitted', fit], ...(fitExact ? [['fit-exact', fitExact] as const] : []), ['true', TRUE_PRIORS]] as const) {
    console.log(`  ${name.padEnd(9)} training ${meanLogLikelihoodGain(stats, posteriors, priors).toFixed(3)}   fresh ${meanLogLikelihoodGain(stats, fresh, priors).toFixed(3)}`);
  }
  if (argv.includes('--fit-only')) return;

  // Held-out regret on fresh people from the true population.
  const testPopulation = (cell: Cell) => usersFrom(TRUE_PRIORS, sqm(cell.cls), test);
  const testSeed = seed + 1000;
  const regret = [
    { name: 'hand-set', regret: heldOut(eng, data, cells, test, testSeed, testPopulation, undefined) },
    { name: 'fitted', regret: heldOut(eng, data, cells, test, testSeed, testPopulation, fit) },
    ...(fitExact ? [{ name: 'fit-exact', regret: heldOut(eng, data, cells, test, testSeed, testPopulation, fitExact) }] : []),
    { name: 'true', regret: heldOut(eng, data, cells, test, testSeed, testPopulation, TRUE_PRIORS) },
  ];
  regretTable('Held-out, true population', regret, seed, resamples);

  // ---- Block 2: the simulator's own people (a different model): the fit is misspecified.
  const cell0: Cell[] = [{ cls: 'one_room', profileLayout: '1K', anchorIdx: 0 }, { cls: 'one_room', profileLayout: '1K', anchorIdx: 1 }, { cls: 'one_room', profileLayout: '1K', anchorIdx: 2 }];
  const sessions2 = collectSessions(eng, data, cell0, train * 3, seed + 5000, () => undefined);
  const fit2 = fitFromSessions(data.areas, data.params, sessions2).priors;
  console.log(`\nBlock 2: misspecified (the simulator's own people). ${sessions2.length} sessions, fitted=${fit2.fitted}`);
  console.log(`  one_room mix: hand-set ${pct(HAND_SET_PRIORS.mix.one_room)} -> fitted ${pct(fit2.mix.one_room)};  shifts affluence ${fit2.scaleShift.affluence.toFixed(2)}, appetite ${fit2.scaleShift.appetite.toFixed(2)}, timeValue ${fit2.scaleShift.timeValue.toFixed(2)}`);
  const none = () => undefined;
  regretTable('Held-out, simulator people', [
    { name: 'hand-set', regret: heldOut(eng, data, cell0, test * 3, seed + 9000, none, undefined) },
    { name: 'fitted', regret: heldOut(eng, data, cell0, test * 3, seed + 9000, none, fit2) },
  ], seed, resamples);
  console.log(`\nTotal ${((performance.now() - t0) / 1000).toFixed(0)}s`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.stack : String(err));
    process.exit(1);
  });
}
