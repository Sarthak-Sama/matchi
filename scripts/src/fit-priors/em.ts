import {
  AFFLUENCE_SIGMA,
  APPETITE_SIGMA,
  ARCHETYPES,
  C_T_SIGMA,
  HAND_SET_PRIORS,
  HOME_FEATURE_KEYS,
  HOME_WEIGHT_SIGMA,
  LAYOUT_CLASSES,
  MAX_LOG_SHIFT,
  MIN_ARCHETYPE_PROB,
  homeOffsetUnder,
} from "@tokyo/shared";
import type {
  FittedPriors,
  HomeFeatureKey,
  HomeProposal,
  HomeShift,
  LayoutClass,
  ProposalStats,
  SessionPosterior,
} from "@tokyo/shared";

import { mean } from "../lib/stats.js";

export interface FitOptions {
  minSessions: number;
  mixPseudoCount: number;
  shiftPseudoCount: number;
  minEss: number;
  maxIterations: number;
  tolerance: number;
  version?: string;
  base?: FittedPriors;
}

const DEFAULT_FIT_OPTIONS: FitOptions = {
  minSessions: 500,
  mixPseudoCount: 40,
  shiftPseudoCount: 100,
  minEss: 20,
  maxIterations: 150,
  tolerance: 1e-5,
};

export interface SessionPosteriorInBlock extends SessionPosterior {
  block: number;
}

export interface FitReport {
  usable: number;
  skippedLowEss: number;
  iterations: number;
  sessionsPerClass: Record<LayoutClass | "unknown", number>;
}

type Shift = FittedPriors["scaleShift"];
type Mix = FittedPriors["mix"];

const K = ARCHETYPES.length;

const LATENTS = [
  { key: "affluence", pick: (s: ProposalStats) => s.logAffluence, sigma: AFFLUENCE_SIGMA },
  { key: "appetite", pick: (s: ProposalStats) => s.logAppetite, sigma: APPETITE_SIGMA },
  { key: "timeValue", pick: (s: ProposalStats) => s.logTimeResidual, sigma: C_T_SIGMA },
] as const;

function shiftRatio(stats: ProposalStats, shift: Shift): Float64Array {
  const out = new Float64Array(stats.n);
  for (const { key, pick, sigma } of LATENTS) {
    const d = shift[key];
    const x = pick(stats);
    for (let i = 0; i < stats.n; i++) {
      out[i]! += (d * x[i]!) / (sigma * sigma) - (d * d) / (2 * sigma * sigma);
    }
  }
  for (let i = 0; i < stats.n; i++) out[i] = Math.exp(out[i]!);
  return out;
}

const classMixOf = (mix: Mix, layoutClass: LayoutClass | null): readonly number[] | null =>
  layoutClass === null ? null : mix[layoutClass];

// The proposal's archetype mix is uniform, hence `* K`.
function sampleRatio(
  stats: ProposalStats,
  shiftRatios: Float64Array,
  classMix: readonly number[] | null,
): Float64Array {
  const ratio = new Float64Array(stats.n);
  for (let i = 0; i < stats.n; i++) {
    const mixTerm = classMix === null ? 1 : classMix[stats.archetype[i]!]! * K;
    ratio[i] = shiftRatios[i]! * mixTerm;
  }
  return ratio;
}

interface SessionExpectation {
  archetypeShare: Float64Array;
  latentMean: Record<(typeof LATENTS)[number]["key"], number>;
}

function expectedStatistics(
  session: SessionPosteriorInBlock,
  stats: ProposalStats,
  ratio: Float64Array,
): SessionExpectation | null {
  const archetypeMass = new Float64Array(K);
  let total = 0;
  for (let i = 0; i < stats.n; i++) {
    const mass = session.weights[i]! * ratio[i]!;
    total += mass;
    archetypeMass[stats.archetype[i]!]! += mass;
  }
  if (!(total > 0)) return null;

  const latentMean = { affluence: 0, appetite: 0, timeValue: 0 };
  for (const { key, pick } of LATENTS) {
    const x = pick(stats);
    let sum = 0;
    for (let i = 0; i < stats.n; i++) sum += session.weights[i]! * ratio[i]! * x[i]!;
    latentMean[key] = sum / total;
  }
  return { archetypeShare: archetypeMass.map((mass) => mass / total), latentMean };
}

interface ExpectedTotals {
  archetypeMass: Record<LayoutClass, number[]>;
  sessionsPerClass: Record<LayoutClass, number>;
  latentSum: SessionExpectation["latentMean"];
}

function sumExpectations(
  sessions: readonly SessionPosteriorInBlock[],
  blocks: readonly ProposalStats[],
  mix: Mix,
  shift: Shift,
): ExpectedTotals {
  const shiftRatios = blocks.map((stats) => shiftRatio(stats, shift));
  const ratios = new Map<string, Float64Array>();
  const ratioFor = (block: number, layoutClass: LayoutClass | null): Float64Array => {
    const key = `${block}:${layoutClass}`;
    let ratio = ratios.get(key);
    if (ratio === undefined) {
      ratio = sampleRatio(blocks[block]!, shiftRatios[block]!, classMixOf(mix, layoutClass));
      ratios.set(key, ratio);
    }
    return ratio;
  };

  const totals: ExpectedTotals = {
    archetypeMass: {
      one_room: new Array(K).fill(0),
      mid: new Array(K).fill(0),
      large: new Array(K).fill(0),
    },
    sessionsPerClass: { one_room: 0, mid: 0, large: 0 },
    latentSum: { affluence: 0, appetite: 0, timeValue: 0 },
  };
  for (const session of sessions) {
    const expectation = expectedStatistics(
      session,
      blocks[session.block]!,
      ratioFor(session.block, session.layoutClass),
    );
    if (expectation === null) continue;
    if (session.layoutClass) {
      const classMass = totals.archetypeMass[session.layoutClass];
      for (let k = 0; k < K; k++) classMass[k]! += expectation.archetypeShare[k]!;
      totals.sessionsPerClass[session.layoutClass]++;
    }
    for (const { key } of LATENTS) totals.latentSum[key] += expectation.latentMean[key];
  }
  return totals;
}

function updateMix(
  mix: number[],
  baseMix: readonly number[],
  mass: readonly number[],
  sessionCount: number,
  pseudoCount: number,
): number {
  const posterior = baseMix.map(
    (p0, k) => (pseudoCount * p0 + mass[k]!) / (pseudoCount + sessionCount),
  );
  const floored = posterior.map((p) => Math.max(p, MIN_ARCHETYPE_PROB));
  const total = floored.reduce((a, b) => a + b, 0);
  let change = 0;
  floored.forEach((p, k) => {
    change = Math.max(change, Math.abs(p / total - mix[k]!));
    mix[k] = p / total;
  });
  return change;
}

// Bounded to one sigma: a larger shift puts the importance ratios in the tails of the shared samples, where the fit chases noise.
function updateShift(
  current: number,
  baseShift: number,
  latentSum: number,
  sessionCount: number,
  pseudoCount: number,
  sigma: number,
): { next: number; change: number } {
  const bound = Math.min(MAX_LOG_SHIFT, sigma);
  const blended = (pseudoCount * baseShift + latentSum) / (sessionCount + pseudoCount);
  const next = Math.max(-bound, Math.min(bound, blended));
  return { next, change: Math.abs(next - current) };
}

function runEm(
  sessions: readonly SessionPosteriorInBlock[],
  blocks: readonly ProposalStats[],
  base: FittedPriors,
  opt: FitOptions,
): { mix: Mix; shift: Shift; iterations: number } {
  const mix: Mix = {
    one_room: [...base.mix.one_room],
    mid: [...base.mix.mid],
    large: [...base.mix.large],
  };
  const shift: Shift = { ...base.scaleShift };

  let iterations = 0;
  for (let iteration = 0; iteration < opt.maxIterations; iteration++) {
    iterations = iteration + 1;
    const totals = sumExpectations(sessions, blocks, mix, shift);

    let change = 0;
    for (const layoutClass of LAYOUT_CLASSES) {
      const classChange = updateMix(
        mix[layoutClass],
        base.mix[layoutClass],
        totals.archetypeMass[layoutClass],
        totals.sessionsPerClass[layoutClass],
        opt.mixPseudoCount,
      );
      change = Math.max(change, classChange);
    }
    for (const { key, sigma } of LATENTS) {
      const update = updateShift(
        shift[key],
        base.scaleShift[key],
        totals.latentSum[key],
        sessions.length,
        opt.shiftPseudoCount,
        sigma,
      );
      change = Math.max(change, update.change);
      shift[key] = update.next;
    }
    if (change < opt.tolerance) break;
  }
  return { mix, shift, iterations };
}

export function fitPriors(
  blocks: readonly ProposalStats[],
  sessions: readonly SessionPosteriorInBlock[],
  options: Partial<FitOptions> = {},
): { priors: FittedPriors; report: FitReport } {
  const opt = { ...DEFAULT_FIT_OPTIONS, ...options };
  const base = opt.base ?? HAND_SET_PRIORS;
  const usableSessions = sessions.filter((s) => s.ess >= opt.minEss);
  const report: FitReport = {
    usable: usableSessions.length,
    skippedLowEss: sessions.length - usableSessions.length,
    iterations: 0,
    sessionsPerClass: { one_room: 0, mid: 0, large: 0, unknown: 0 },
  };
  for (const s of usableSessions) report.sessionsPerClass[s.layoutClass ?? "unknown"]++;
  const version = opt.version ?? `fit-${usableSessions.length}`;
  const info = {
    minSessions: opt.minSessions,
    mixPseudoCount: opt.mixPseudoCount,
    shiftPseudoCount: opt.shiftPseudoCount,
    ...report,
  };
  if (usableSessions.length < opt.minSessions) {
    const priors = {
      ...base,
      version: `${version}-below-gate`,
      sessions: usableSessions.length,
      info,
    };
    return { priors, report };
  }

  const { mix, shift, iterations } = runEm(usableSessions, blocks, base, opt);
  report.iterations = iterations;

  const priors: FittedPriors = {
    kind: "matchi-fitted-priors",
    version,
    fitted: true,
    source: "session-fit",
    sessions: usableSessions.length,
    mix,
    scaleShift: shift,
    info: { ...info, iterations: report.iterations },
  };
  return { priors, report };
}

export function meanLogLikelihoodGain(
  blocks: readonly ProposalStats[],
  sessions: readonly SessionPosteriorInBlock[],
  priors: FittedPriors,
): number {
  const shiftRatios = blocks.map((stats) => shiftRatio(stats, priors.scaleShift));
  const noShift = blocks.map((stats) => new Float64Array(stats.n).fill(1));
  let total = 0;
  let used = 0;
  for (const session of sessions) {
    const stats = blocks[session.block]!;
    const layoutClass = session.layoutClass;
    const ratio = sampleRatio(
      stats,
      shiftRatios[session.block]!,
      classMixOf(priors.mix, layoutClass),
    );
    const handSetRatio = sampleRatio(
      stats,
      noShift[session.block]!,
      classMixOf(HAND_SET_PRIORS.mix, layoutClass),
    );
    let marginal = 0;
    let handSetMarginal = 0;
    for (let i = 0; i < stats.n; i++) {
      marginal += session.weights[i]! * ratio[i]!;
      handSetMarginal += session.weights[i]! * handSetRatio[i]!;
    }
    if (marginal > 0 && handSetMarginal > 0) {
      total += Math.log(marginal / handSetMarginal);
      used++;
    }
  }
  return used > 0 ? total / used : 0;
}

const HOME_WEIGHTS = HOME_FEATURE_KEYS.length;
// Low on purpose: leaving out the people with the strongest tastes would flatten the average.
const HOME_MIN_ESS = 5;
// A few choices tell little about one person, so even ten of these would pull the average of 500
// people well back towards the current set.
const HOME_PSEUDO_COUNT = 1;
// Of the log of a typical value: known to within about 40%, better than a hand-set guess. A weight
// held still pushes its share onto the ones that come with it, so this is not stricter.
const HOME_MAX_STANDARD_ERROR = 0.35;
const HELD_OUT_EVERY = 5;
const HOME_MAX_ITERATIONS = 100;
// Far below what 500 sessions can tell apart.
const HOME_TOLERANCE = 3e-4;

export interface HomePosterior {
  weights: Float32Array;
  ess: number;
  block: number;
}

export interface HomeWeightReport {
  // Against the hand-set value: 1.2 is a fifth more.
  timesHandSet: number;
  // Of the log of the value. Null when the choices say nothing about it.
  standardError: number | null;
  learned: boolean;
}

export interface HomeFitReport {
  result: "too_few_sessions" | "predicts_no_better" | "nothing_identified" | "learned";
  sessions: number;
  needed: number;
  skippedLowEss: number;
  weights?: Record<HomeFeatureKey, HomeWeightReport>;
  // How much likelier the held-out sessions' choices are under the new set, as a mean log ratio.
  heldOut?: { sessions: number; gain: number; standardError: number };
}

interface ShiftedBlock {
  density: Float64Array;
  centre: Float64Array;
}

// Each sample under the shifted weights: how much likelier it became, and where it puts each centre.
function shiftBlock({ n, offsets }: HomeProposal, shift: readonly number[]): ShiftedBlock {
  const density = new Float64Array(n).fill(1);
  const centre = new Float64Array(n * HOME_WEIGHTS);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < HOME_WEIGHTS; j++) {
      const at = i * HOME_WEIGHTS + j;
      const moved = homeOffsetUnder(offsets[at]!, shift[j]!);
      density[i]! *= moved.density / homeOffsetUnder(offsets[at]!, 0).density;
      centre[at] = moved.centre;
    }
  }
  return { density, centre };
}

function expectedCentres(session: HomePosterior, block: ShiftedBlock): number[] {
  const sums = new Array<number>(HOME_WEIGHTS).fill(0);
  let total = 0;
  for (let i = 0; i < session.weights.length; i++) {
    const mass = session.weights[i]! * block.density[i]!;
    total += mass;
    for (let j = 0; j < HOME_WEIGHTS; j++) sums[j]! += mass * block.centre[i * HOME_WEIGHTS + j]!;
  }
  return sums.map((sum) => sum / total);
}

function centresOf(
  sessions: readonly HomePosterior[],
  proposals: readonly HomeProposal[],
  shift: readonly number[],
): number[][] {
  const blocks = proposals.map((proposal) => shiftBlock(proposal, shift));
  return sessions.map((session) => expectedCentres(session, blocks[session.block]!));
}

interface HomeEmInput {
  sessions: readonly HomePosterior[];
  proposals: readonly HomeProposal[];
  // The current set, as logs against the hand-set one.
  current: readonly number[];
  isFree: readonly boolean[];
}

function runHomeEm({ sessions, proposals, current, isFree }: HomeEmInput): number[] {
  let shift = new Array<number>(HOME_WEIGHTS).fill(0);
  for (let iteration = 0; iteration < HOME_MAX_ITERATIONS; iteration++) {
    const centres = centresOf(sessions, proposals, shift);
    const next = shift.map((_, j) => {
      if (!isFree[j]) return 0;
      const sum = centres.reduce((total, row) => total + row[j]!, 0);
      const moved = sum / (sessions.length + HOME_PSEUDO_COUNT);
      // One sigma at most from the samples it was judged with, as for areas.
      const near = Math.max(-HOME_WEIGHT_SIGMA, Math.min(HOME_WEIGHT_SIGMA, moved));
      const total = Math.max(-MAX_LOG_SHIFT, Math.min(MAX_LOG_SHIFT, current[j]! + near));
      return total - current[j]!;
    });
    const change = Math.max(...next.map((value, j) => Math.abs(value - shift[j]!)));
    shift = next;
    if (change < HOME_TOLERANCE) break;
  }
  return shift;
}

function invert(matrix: readonly (readonly number[])[]): number[][] | null {
  const size = matrix.length;
  const rows = matrix.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let i = column + 1; i < size; i++) {
      if (Math.abs(rows[i]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = i;
    }
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    const lead = rows[column]![column]!;
    if (Math.abs(lead) < 1e-9) return null;
    rows[column] = rows[column]!.map((value) => value / lead);
    for (let i = 0; i < size; i++) {
      const factor = rows[i]![column]!;
      if (i === column || factor === 0) continue;
      rows[i] = rows[i]!.map((value, j) => value - factor * rows[column]![j]!);
    }
  }
  return rows.map((row) => row.slice(size));
}

// From how much the sessions disagree about each centre. A weight the choices are silent on has
// the same centre in every session, so it carries no information.
function standardErrors(centres: readonly number[][]): (number | null)[] {
  const variance = HOME_WEIGHT_SIGMA * HOME_WEIGHT_SIGMA;
  const middle = HOME_FEATURE_KEYS.map((_, j) => mean(centres.map((row) => row[j]!)));
  const scores = centres.map((row) => row.map((value, j) => (value - middle[j]!) / variance));
  const information = (a: number, b: number): number =>
    scores.reduce((sum, row) => sum + row[a]! * row[b]!, 0);
  const told = middle.map((_, j) => j).filter((j) => information(j, j) > 1);
  const covariance = invert(told.map((a) => told.map((b) => information(a, b))));
  return middle.map((_, j) => {
    const at = told.indexOf(j);
    const found = at < 0 ? undefined : covariance?.[at]?.[at];
    return found !== undefined && found > 0 ? Math.sqrt(found) : null;
  });
}

function heldOutGain(
  sessions: readonly HomePosterior[],
  proposals: readonly HomeProposal[],
  shift: readonly number[],
): { sessions: number; gain: number; standardError: number } {
  const blocks = proposals.map((proposal) => shiftBlock(proposal, shift));
  const gains = sessions.map(({ weights, block }) => {
    const { density } = blocks[block]!;
    return Math.log(weights.reduce((sum, weight, i) => sum + weight * density[i]!, 0));
  });
  const gain = mean(gains);
  const spread = mean(gains.map((one) => (one - gain) ** 2));
  return { sessions: gains.length, gain, standardError: Math.sqrt(spread / gains.length) };
}

const NO_SHIFT = Object.fromEntries(HOME_FEATURE_KEYS.map((key) => [key, 0])) as HomeShift;

// The typical yen value of each home weight. The result is null, and nothing changes, below the
// session gate and when choices it was not fitted on are not clearly likelier than under `base`.
export function fitHomeWeights(
  proposals: readonly HomeProposal[],
  posteriors: readonly HomePosterior[],
  { minSessions = DEFAULT_FIT_OPTIONS.minSessions, base = HAND_SET_PRIORS }: Partial<FitOptions>,
): { homeShift: HomeShift | null; report: HomeFitReport } {
  const usable = posteriors.filter((posterior) => posterior.ess >= HOME_MIN_ESS);
  const report = {
    sessions: posteriors.length,
    needed: minSessions,
    skippedLowEss: posteriors.length - usable.length,
  };
  if (posteriors.length < minSessions) {
    return { homeShift: null, report: { result: "too_few_sessions", ...report } };
  }
  const training = usable.filter((_, i) => i % HELD_OUT_EVERY !== 0);
  const heldOut = usable.filter((_, i) => i % HELD_OUT_EVERY === 0);
  const currentShift = base.homeShift ?? NO_SHIFT;
  const current = HOME_FEATURE_KEYS.map((key) => currentShift[key]);

  const all = { sessions: training, proposals, current, isFree: current.map(() => true) };
  const errors = standardErrors(centresOf(training, proposals, runHomeEm(all)));
  const isFree = errors.map((error) => error !== null && error <= HOME_MAX_STANDARD_ERROR);
  const moved = runHomeEm({ ...all, isFree });
  const homeShift = Object.fromEntries(
    HOME_FEATURE_KEYS.map((key, j) => [key, current[j]! + moved[j]!]),
  ) as HomeShift;
  const weights = Object.fromEntries(
    HOME_FEATURE_KEYS.map((key, j) => [
      key,
      {
        timesHandSet: Math.exp(homeShift[key]),
        standardError: errors[j]!,
        learned: isFree[j]!,
      },
    ]),
  ) as Record<HomeFeatureKey, HomeWeightReport>;
  if (!isFree.includes(true)) {
    return { homeShift: null, report: { result: "nothing_identified", ...report, weights } };
  }
  const gain = heldOutGain(heldOut, proposals, moved);
  // More than chance alone would often give.
  const isBetter = gain.gain > gain.standardError;
  return {
    homeShift: isBetter ? homeShift : null,
    report: {
      result: isBetter ? "learned" : "predicts_no_better",
      ...report,
      weights,
      heldOut: gain,
    },
  };
}
