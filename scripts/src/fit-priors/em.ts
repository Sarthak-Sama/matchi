// EM with shrinkage toward the base priors: Dirichlet(alpha0 * pi0) prior on the archetype mix, Normal(0, sigma^2 / kappa) prior on each shift, both MAP; below `minSessions` the base priors come back unchanged.
import {
  AFFLUENCE_SIGMA,
  APPETITE_SIGMA,
  ARCHETYPES,
  C_T_SIGMA,
  HAND_SET_PRIORS,
  LAYOUT_CLASSES,
  MAX_LOG_SHIFT,
  MIN_ARCHETYPE_PROB,
} from "@tokyo/shared";
import type { FittedPriors, LayoutClass, ProposalStats, SessionPosterior } from "@tokyo/shared";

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

/**
 * Importance ratio of every sample for a layout class: its shift ratio times the
 * class mix over the proposal's mix, which is uniform (hence `* K`).
 * A session without a layout class carries no mix term.
 */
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

/**
 * MAP update of one latent's shift. It stays within one sigma of the base: a larger shift puts
 * the importance ratios in the tails of the shared samples, where the fit chases noise.
 */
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

  const mix: Mix = {
    one_room: [...base.mix.one_room],
    mid: [...base.mix.mid],
    large: [...base.mix.large],
  };
  const shift: Shift = { ...base.scaleShift };

  for (let iteration = 0; iteration < opt.maxIterations; iteration++) {
    report.iterations = iteration + 1;
    const totals = sumExpectations(usableSessions, blocks, mix, shift);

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
        usableSessions.length,
        opt.shiftPseudoCount,
        sigma,
      );
      change = Math.max(change, update.change);
      shift[key] = update.next;
    }
    if (change < opt.tolerance) break;
  }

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
