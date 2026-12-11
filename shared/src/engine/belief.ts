// The belief about the person: effective sample size, replay of the evidence
// log, weighted summaries (docs/plans/engine-spec.md, "The belief about the
// person"). Deterministic; no DB, no model.
import { DEFAULTS } from "./defaults.js";
import { clampUnit } from "./evidence.js";
import {
  AFFLUENCE_INDEX,
  BARS_INDEX,
  C_T_INDEX,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  PARAM_KEYS,
  SOURCE_EPSILON,
  STRENGTH_ALPHA,
  type Belief,
  type BoundLikelihood,
  type BeliefSummary,
  type EvidenceSource,
  type LoggedEvidence,
  type ParamKey,
  type ParamSummary,
} from "./types.js";

export function effectiveSampleSize(weights: Float64Array): number {
  let s = 0;
  for (let i = 0; i < weights.length; i++) s += weights[i]! * weights[i]!;
  return s > 0 ? 1 / s : 0;
}

/** Lapse rate of one item: by who produced it, text when unstated. */
export function itemEpsilon(e: { source?: EvidenceSource }): number {
  return SOURCE_EPSILON[e.source ?? "text"];
}

/** ESS before any rejuvenation move; after one the weights are uniform and ESS would always read n. */
export function preMoveEss(belief: Belief): number {
  return belief.essBeforeMove ?? effectiveSampleSize(belief.weights);
}

function compareIds(a: LoggedEvidence, b: LoggedEvidence): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Weights proportional to exp(logw), the max subtracted first. `fallback` is
 * returned when every entry is -Infinity.
 */
function normalizeLogWeights(logw: Float64Array, fallback: Float64Array): Float64Array {
  const n = logw.length;
  let max = -Infinity;
  for (let i = 0; i < n; i++) if (logw[i]! > max) max = logw[i]!;
  const weights = new Float64Array(n);
  if (!Number.isFinite(max)) {
    weights.set(fallback);
    return weights;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.exp(logw[i]! - max);
    weights[i] = w;
    sum += w;
  }
  for (let i = 0; i < n; i++) weights[i] = weights[i]! / sum;
  return weights;
}

/** logw[i] += alpha_e log((1 - eps_e) L_e(theta_i) + eps_e) for one item; `out` is scratch of length n. */
function addItemLogLikelihood(
  logw: Float64Array,
  belief: Belief,
  e: LoggedEvidence,
  likelihood: BoundLikelihood,
  out: Float64Array,
  epsilon?: number,
): void {
  out.fill(0);
  likelihood(e, belief, out);
  const alpha = STRENGTH_ALPHA[e.strength ?? "normal"] ?? 1;
  const eps = epsilon ?? itemEpsilon(e);
  for (let i = 0; i < belief.n; i++) {
    logw[i] = logw[i]! + alpha * Math.log((1 - eps) * clampUnit(out[i]!) + eps);
  }
}

/** logw[i] += sum_e alpha_e log((1 - eps_e) L_e(theta_i) + eps_e), items in id order so any log order gives bit-identical weights. */
export function addLogLikelihood(
  logw: Float64Array,
  belief: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
): void {
  const ordered = [...log].sort(compareIds);
  const out = new Float64Array(belief.n);
  for (const e of ordered) addItemLogLikelihood(logw, belief, e, likelihood, out, epsilon);
}

/**
 * Prior times every likelihood in the log:
 * pi_i proportional to prior_i * prod_e ((1 - eps_e) L_e(theta_i) + eps_e)^alpha_e,
 * eps_e = SOURCE_EPSILON[source] unless `epsilon` overrides it. Accumulated as
 * log weights and normalised once.
 */
export function replay(
  prior: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
): Belief {
  const logw = new Float64Array(prior.n);
  for (let i = 0; i < prior.n; i++) logw[i] = Math.log(prior.weights[i]!);
  addLogLikelihood(logw, prior, log, likelihood, epsilon);
  // Everything ruled out (epsilon 0): keep the prior.
  const weights = normalizeLogWeights(logw, prior.weights);
  return {
    n: prior.n,
    theta: prior.theta,
    archetype: prior.archetype,
    weights,
    scale: prior.scale,
    priors: prior.priors,
  };
}

/** Each item's own log-likelihood row, as replay adds it. */
export function itemLogLikelihoods(
  belief: Belief,
  items: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
): Float64Array[] {
  const out = new Float64Array(belief.n);
  return items.map((e) => {
    const row = new Float64Array(belief.n);
    addItemLogLikelihood(row, belief, e, likelihood, out);
    return row;
  });
}

/** Normalised weights from the prior weights times exp(logLik); uniform when everything is ruled out. */
export function weightsFromLogLikelihood(prior: Belief, logLik: Float64Array): Float64Array {
  const n = prior.n;
  const logw = new Float64Array(n);
  for (let i = 0; i < n; i++) logw[i] = Math.log(prior.weights[i]!) + logLik[i]!;
  return normalizeLogWeights(logw, new Float64Array(n).fill(n > 0 ? 1 / n : 0));
}

export function weightedMedian(belief: Belief, p: number): number {
  return weightedQuantiles(belief, p, [0.5])[0]!;
}

/** Weighted quantiles of one parameter: smallest value whose cumulative weight reaches q. */
function weightedQuantiles(belief: Belief, p: number, qs: readonly number[]): number[] {
  const values = new Float64Array(belief.n);
  for (let i = 0; i < belief.n; i++) values[i] = belief.theta[i * PARAM_COUNT + p]!;
  return fastQuantiles(values, belief.weights, qs);
}

/**
 * Weighted quantiles: the smallest value whose cumulative weight reaches q.
 * No comparator sort: the values are sorted natively and each sample's weight is added at its
 * value's rank (ties share a rank, and their order never changes a quantile).
 */
function fastQuantiles(
  values: Float64Array,
  weights: Float64Array,
  qs: readonly number[],
): number[] {
  const n = values.length;
  const sorted = Float64Array.from(values).sort();
  const atRank = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const r = lowerBound(sorted, values[i]!);
    atRank[r] = atRank[r]! + weights[i]!;
    total += weights[i]!;
  }
  const out = qs.map(() => (n > 0 ? sorted[n - 1]! : NaN));
  let cum = 0;
  let next = 0;
  for (let r = 0; r < n && next < qs.length; r++) {
    cum += atRank[r]!;
    while (next < qs.length && cum >= qs[next]! * total - 1e-12) out[next++] = sorted[r]!;
  }
  return out;
}

/** First index of `sorted` holding a value >= x. */
function lowerBound(sorted: Float64Array, x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** log|theta_p|, theta_p for bars (sign-flipped and spike draws sort by magnitude). */
function widthValues(belief: Belief, p: number): Float64Array {
  const v = new Float64Array(belief.n);
  for (let i = 0; i < belief.n; i++) {
    const x = belief.theta[i * PARAM_COUNT + p]!;
    v[i] = p === BARS_INDEX ? x : Math.log(Math.abs(x) || Number.MIN_VALUE);
  }
  return v;
}

/**
 * p10-p90 width of c_T and each feature weight (the yen parameters, in
 * PARAM_KEYS order up to lambda_B), under the belief's weights. Measured on
 * log|theta| (bars: on theta), the scale the prior is drawn on: in yen a
 * belief that moved up would read as wider even when it is sharper.
 */
export function paramWidths(belief: Belief): Float64Array {
  const out = new Float64Array(LAMBDA_B_INDEX);
  for (let p = 0; p < LAMBDA_B_INDEX; p++) {
    const [p10, p90] = fastQuantiles(widthValues(belief, p), belief.weights, [0.1, 0.9]) as [
      number,
      number,
    ];
    out[p] = p90 - p10;
  }
  return out;
}

/** 1 - mean over the yen parameters of posterior width / prior width, each ratio capped at 1; 0 without prior widths. */
export function informationShare(belief: Belief, priorWidths: Float64Array | undefined): number {
  if (!priorWidths || priorWidths.length === 0) return 0;
  const post = paramWidths(belief);
  let sum = 0;
  let count = 0;
  for (let p = 0; p < priorWidths.length; p++) {
    if (!(priorWidths[p]! > 0)) continue;
    sum += Math.min(1, post[p]! / priorWidths[p]!);
    count++;
  }
  return count > 0 ? Math.max(0, 1 - sum / count) : 0;
}

/** Weighted median and 10th to 90th percentile per parameter, plus ESS. */
export function summarizeBelief(belief: Belief, essFloor = DEFAULTS.essFloor): BeliefSummary {
  const params: ParamSummary[] = PARAM_KEYS.map((param, p) => {
    const [p10, median, p90] = weightedQuantiles(belief, p, [0.1, 0.5, 0.9]) as [
      number,
      number,
      number,
    ];
    const yen = p < LAMBDA_B_INDEX;
    return {
      param,
      median,
      p10,
      p90,
      shareOfBudget: yen
        ? { median: median / belief.scale, p10: p10 / belief.scale, p90: p90 / belief.scale }
        : null,
    };
  });
  const ess = preMoveEss(belief);
  return { params, ess, lowConfidence: ess < essFloor, scale: belief.scale };
}

/**
 * The parameter that most distinguishes the samples in `mask` from all
 * samples: largest |mean within - mean overall| / overall sd. ratio is mean
 * within / mean overall (0 when the overall mean is 0).
 */
export function distinguishingParam(
  belief: Belief,
  mask: Uint8Array,
): { param: ParamKey; direction: "higher" | "lower"; weight: number; ratio: number } | null {
  const { mean, sd } = weightedMoments(belief);
  const within = new Float64Array(PARAM_COUNT);
  let weight = 0;
  for (let i = 0; i < belief.n; i++) {
    if (!mask[i]) continue;
    const w = belief.weights[i]!;
    weight += w;
    for (let p = 0; p < PARAM_COUNT; p++)
      within[p] = within[p]! + w * belief.theta[i * PARAM_COUNT + p]!;
  }
  if (!(weight > 0)) return null;
  let best = 0;
  let bestZ = -1;
  // The latent factors are already inside c_T and the weights; only the utility's own parameters can be named.
  for (let p = 0; p < AFFLUENCE_INDEX; p++) {
    within[p] = within[p]! / weight;
    const z = sd[p]! > 0 ? Math.abs(within[p]! - mean[p]!) / sd[p]! : 0;
    if (z > bestZ) {
      bestZ = z;
      best = p;
    }
  }
  const direction = within[best]! >= mean[best]! ? "higher" : "lower";
  const ratio = mean[best]! !== 0 ? within[best]! / mean[best]! : 0;
  return { param: PARAM_KEYS[best]!, direction, weight, ratio };
}

/** Weighted mean and standard deviation of every parameter, plus the mean of gamma * c_T (for exact expected U). */
export function weightedMoments(belief: Belief): {
  mean: Float64Array;
  sd: Float64Array;
  gammaCt: number;
} {
  const mean = new Float64Array(PARAM_COUNT);
  const sq = new Float64Array(PARAM_COUNT);
  let gammaCt = 0;
  let total = 0;
  for (let i = 0; i < belief.n; i++) {
    const w = belief.weights[i]!;
    total += w;
    const row = i * PARAM_COUNT;
    for (let p = 0; p < PARAM_COUNT; p++) {
      const v = belief.theta[row + p]!;
      mean[p] = mean[p]! + w * v;
      sq[p] = sq[p]! + w * v * v;
    }
    gammaCt += w * belief.theta[row + GAMMA_INDEX]! * belief.theta[row + C_T_INDEX]!;
  }
  const sd = new Float64Array(PARAM_COUNT);
  if (total > 0) {
    for (let p = 0; p < PARAM_COUNT; p++) {
      mean[p] = mean[p]! / total;
      sd[p] = Math.sqrt(Math.max(0, sq[p]! / total - mean[p]! * mean[p]!));
    }
    gammaCt /= total;
  }
  return { mean, sd, gammaCt };
}
