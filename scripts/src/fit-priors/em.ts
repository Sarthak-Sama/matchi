// R15: fits the archetype mix (per layout class) and the three latent-scale
// shifts from session posteriors, by EM with shrinkage toward the hand-set priors (or the `base` option: R15 public statistics).
//
// Model. A session's person is drawn from the prior: archetype k ~ pi_class, and
// three latent log scales a (affluence), p (appetite), r (time-value residual)
// ~ Normal(delta, sigma^2) with delta = 0 in the hand-set prior. Each session
// leaves only a likelihood over that person (its replayed evidence plus the
// final pick). The fit reweights the shared prior samples (a prior change is an
// importance ratio on k, a, p, r) and iterates:
//   E: resp_s,i ~ w_s,i * ratio(i; pi, delta)         (w = the session posterior)
//   M: pi_c[k] = (alpha0 * pi0_c[k] + sum_s in c resp mass on k) / (alpha0 + n_c)
//                 (Dirichlet(alpha0 * pi0) prior, MAP)
//      delta_x = sum_s E_s[x] / (n + kappa)
//                 (Normal(0, sigma_x^2 / kappa) prior on the mean, MAP)
// Fewer than `minSessions` usable sessions: the hand-set priors come back unchanged.
import { AFFLUENCE_SIGMA, APPETITE_SIGMA, ARCHETYPES, C_T_SIGMA, HAND_SET_PRIORS, LAYOUT_CLASSES, MAX_LOG_SHIFT, MIN_ARCHETYPE_PROB } from '@tokyo/shared';
import type { FittedPriors, LayoutClass, ProposalStats, SessionPosterior } from '@tokyo/shared';

export interface FitOptions {
  /** Below this many usable sessions the output is the hand-set priors. */
  minSessions: number;
  /** Dirichlet pseudo-sessions behind the hand-set mix of each layout class. */
  mixPseudoCount: number;
  /** Pseudo-sessions behind the hand-set (zero) shift of each latent scale. */
  shiftPseudoCount: number;
  /** A session whose posterior has fewer effective samples than this is dropped (the replay collapsed). */
  minEss: number;
  maxIterations: number;
  tolerance: number;
  version?: string;
  /** What the fit shrinks toward and returns below the gate: the hand-set priors, or a public-statistics file (derive-public-priors.ts). */
  base?: FittedPriors;
}

export const DEFAULT_FIT_OPTIONS: FitOptions = { minSessions: 500, mixPseudoCount: 40, shiftPseudoCount: 100, minEss: 20, maxIterations: 150, tolerance: 1e-5 };

/** A session posterior and the index of the sample set (proposal block) it was replayed on. */
export interface SessionPosteriorInBlock extends SessionPosterior {
  block: number;
}

export interface FitReport {
  usable: number;
  skippedLowEss: number;
  iterations: number;
  sessionsPerClass: Record<LayoutClass | 'unknown', number>;
}

const K = ARCHETYPES.length;

const LATENTS = [
  { key: 'affluence', pick: (s: ProposalStats) => s.logAffluence, sigma: AFFLUENCE_SIGMA },
  { key: 'appetite', pick: (s: ProposalStats) => s.logAppetite, sigma: APPETITE_SIGMA },
  { key: 'timeValue', pick: (s: ProposalStats) => s.logTimeResidual, sigma: C_T_SIGMA },
] as const;

/** exp of the log importance ratio of the three scale shifts, per sample: delta * x / sigma^2 - delta^2 / (2 sigma^2) summed. */
function shiftRatio(stats: ProposalStats, shift: FittedPriors['scaleShift']): Float64Array {
  const out = new Float64Array(stats.n);
  for (const { key, pick, sigma } of LATENTS) {
    const d = shift[key];
    const x = pick(stats);
    for (let i = 0; i < stats.n; i++) out[i]! += (d * x[i]!) / (sigma * sigma) - (d * d) / (2 * sigma * sigma);
  }
  for (let i = 0; i < stats.n; i++) out[i] = Math.exp(out[i]!);
  return out;
}

/** The fitted priors, or the hand-set ones (fitted: false) when the gate is not met. */
export function fitPriors(blocks: readonly ProposalStats[], sessions: readonly SessionPosteriorInBlock[], options: Partial<FitOptions> = {}): { priors: FittedPriors; report: FitReport } {
  const opt = { ...DEFAULT_FIT_OPTIONS, ...options };
  const base = opt.base ?? HAND_SET_PRIORS;
  const usableSessions = sessions.filter((s) => s.ess >= opt.minEss);
  const report: FitReport = {
    usable: usableSessions.length,
    skippedLowEss: sessions.length - usableSessions.length,
    iterations: 0,
    sessionsPerClass: { one_room: 0, mid: 0, large: 0, unknown: 0 },
  };
  for (const s of usableSessions) report.sessionsPerClass[s.layoutClass ?? 'unknown']++;
  const version = opt.version ?? `fit-${usableSessions.length}`;
  const info = { minSessions: opt.minSessions, mixPseudoCount: opt.mixPseudoCount, shiftPseudoCount: opt.shiftPseudoCount, ...report };
  if (usableSessions.length < opt.minSessions) {
    return { priors: { ...base, version: `${version}-below-gate`, sessions: usableSessions.length, info }, report };
  }

  const mix: Record<LayoutClass, number[]> = { one_room: [...base.mix.one_room], mid: [...base.mix.mid], large: [...base.mix.large] };
  const shift = { ...base.scaleShift };

  for (let iter = 0; iter < opt.maxIterations; iter++) {
    report.iterations = iter + 1;
    // Importance ratio of every sample of every block under the current prior; filled on first use in this iteration.
    const ratios = new Map<number, Float64Array>();
    const shiftRatios = blocks.map((st) => shiftRatio(st, shift));
    const ratioFor = (block: number, cls: LayoutClass | null): Float64Array => {
      const key = block * 4 + (cls === null ? 3 : LAYOUT_CLASSES.indexOf(cls));
      let r = ratios.get(key);
      if (!r) {
        const st = blocks[block]!;
        const sr = shiftRatios[block]!;
        r = new Float64Array(st.n);
        for (let i = 0; i < st.n; i++) r[i] = sr[i]! * (cls === null ? 1 : mix[cls][st.archetype[i]!]! * K); // the proposal's mix is uniform
        ratios.set(key, r);
      }
      return r;
    };
    const counts: Record<LayoutClass, number[]> = { one_room: new Array(K).fill(0), mid: new Array(K).fill(0), large: new Array(K).fill(0) };
    const perClass: Record<LayoutClass, number> = { one_room: 0, mid: 0, large: 0 };
    const sums = { affluence: 0, appetite: 0, timeValue: 0 };
    const byArch = new Float64Array(K);
    for (const s of usableSessions) {
      const stats = blocks[s.block]!;
      const ratio = ratioFor(s.block, s.layoutClass);
      byArch.fill(0);
      let total = 0;
      let sa = 0;
      let sp = 0;
      let st = 0;
      for (let i = 0; i < stats.n; i++) {
        const t = s.weights[i]! * ratio[i]!;
        total += t;
        byArch[stats.archetype[i]!]! += t;
        sa += t * stats.logAffluence[i]!;
        sp += t * stats.logAppetite[i]!;
        st += t * stats.logTimeResidual[i]!;
      }
      if (!(total > 0)) continue;
      if (s.layoutClass) {
        for (let k = 0; k < K; k++) counts[s.layoutClass][k]! += byArch[k]! / total;
        perClass[s.layoutClass]++;
      }
      sums.affluence += sa / total;
      sums.appetite += sp / total;
      sums.timeValue += st / total;
    }

    let change = 0;
    for (const c of LAYOUT_CLASSES) {
      const next = base.mix[c].map((p0, k) => (opt.mixPseudoCount * p0 + counts[c][k]!) / (opt.mixPseudoCount + perClass[c]));
      const floored = next.map((p) => Math.max(p, MIN_ARCHETYPE_PROB));
      const sum = floored.reduce((a, b) => a + b, 0);
      floored.forEach((p, k) => {
        change = Math.max(change, Math.abs(p / sum - mix[c][k]!));
        mix[c][k] = p / sum;
      });
    }
    for (const { key, sigma } of LATENTS) {
      // Within one sigma of the hand-set median: a larger shift puts the importance ratios in the tails of the shared samples, where the fit chases noise.
      // The Normal prior on the shift is centred on the base's shift (0 for the hand-set priors).
      const bound = Math.min(MAX_LOG_SHIFT, sigma);
      const next = Math.max(-bound, Math.min(bound, (opt.shiftPseudoCount * base.scaleShift[key] + sums[key]) / (usableSessions.length + opt.shiftPseudoCount)));
      change = Math.max(change, Math.abs(next - shift[key]));
      shift[key] = next;
    }
    if (change < opt.tolerance) break;
  }

  return { priors: { kind: 'matchi-fitted-priors', version, fitted: true, source: 'session-fit', sessions: usableSessions.length, mix, scaleShift: shift, info: { ...info, iterations: report.iterations } }, report };
}

/**
 * Mean over sessions of log( marginal likelihood under `priors` / marginal
 * likelihood under the hand-set priors ): what the fit maximises, per session.
 * Positive = these priors explain the sessions better than the hand-set ones.
 * Use it on sessions the fit did not see.
 */
export function meanLogLikelihoodGain(blocks: readonly ProposalStats[], sessions: readonly SessionPosteriorInBlock[], priors: FittedPriors): number {
  const shiftRatios = blocks.map((st) => shiftRatio(st, priors.scaleShift));
  let total = 0;
  let used = 0;
  for (const s of sessions) {
    // A prior's marginal likelihood is sum_i w_i * ratio_i (ratio to the uniform-mix proposal the weights were taken under).
    const stats = blocks[s.block]!;
    const sr = shiftRatios[s.block]!;
    let z = 0;
    let zHand = 0;
    for (let i = 0; i < stats.n; i++) {
      const k = stats.archetype[i]!;
      z += s.weights[i]! * (s.layoutClass ? priors.mix[s.layoutClass][k]! * K : 1) * sr[i]!;
      zHand += s.weights[i]! * (s.layoutClass ? HAND_SET_PRIORS.mix[s.layoutClass][k]! * K : 1);
    }
    if (z > 0 && zHand > 0) {
      total += Math.log(z / zHand);
      used++;
    }
  }
  return used > 0 ? total / used : 0;
}
