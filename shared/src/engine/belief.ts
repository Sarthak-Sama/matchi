// The belief about the person: prior sampling, replay, rejuvenation and the summary.
// rejuvenate() reads evidence.ts and recommend.ts, which import constants from
// here; the cycle is safe because nothing is read at module load.
import { bindLikelihood } from "./evidence.js";
import { HAND_SET_PRIORS, layoutClassOf } from "./priors.js";
import { noiseFreeUtilities } from "./recommend.js";
import { createRng } from "./rng.js";
import {
  ARCHETYPES,
  FEATURE_KEYS,
  PARAM_COUNT,
  PARAM_KEYS,
  SOURCE_EPSILON,
  STRENGTH_ALPHA,
  type AreaContext,
  type Archetype,
  type Belief,
  type BoundLikelihood,
  type EffectiveSampleSize,
  type EvidenceSource,
  type FeatureKey,
  type LoggedEvidence,
  type ParamKey,
  type ParamSummary,
  type Profile,
  type Replay,
  type Rng,
  type SamplePrior,
  type SummarizeBelief,
  type UtilityMatrix,
} from "./types.js";

export const DEFAULT_SAMPLES = 4000;
export const DEFAULT_ESS_FLOOR = 200;

/** Index of each parameter in a packed sample. */
export const C_T_INDEX = 0;
export const FEATURE_OFFSET = 1;
export const LAMBDA_B_INDEX = FEATURE_OFFSET + FEATURE_KEYS.length; // 15
export const GAMMA_INDEX = LAMBDA_B_INDEX + 1; // 16
export const AFFLUENCE_INDEX = GAMMA_INDEX + 1; // 17
export const APPETITE_INDEX = AFFLUENCE_INDEX + 1; // 18

/** c_T median = scale / 133 (rent a third of pay, 160 paid hours, time at 40% of hourly pay). */
export const C_T_DIVISOR = 133;
export const C_T_SIGMA = 0.7;
/** Marginal log-sd of a feature weight before affluence. */
export const W_SIGMA = 0.8;
/** Standard deviation of the either-sign weight (bars), as a share of scale. */
export const BARS_SD_SHARE = 0.03;
export const LAMBDA_B_SIGMA = 0.7;
export const GAMMA_MEDIAN = 3;
export const GAMMA_SIGMA = 0.5;

/**
 * Latent affluence multiplies every yen parameter (c_T and the weights), so the
 * budget is not the only unit of value: a tight budget with high affluence
 * values time and amenities more.
 */
export const AFFLUENCE_SIGMA = 0.5;
/** Shared amenity appetite on every positive-sign weight, so the weights are correlated. */
export const APPETITE_SIGMA = 0.4;
/** Residual log-sd of an appetite weight, so its marginal spread stays W_SIGMA. */
export const W_RESIDUAL_SIGMA = Math.sqrt(W_SIGMA * W_SIGMA - APPETITE_SIGMA * APPETITE_SIGMA);
/** Spike-and-slab: with this probability a weight is "don't care", its centre times SPIKE_SHARE. */
export const SPIKE_PROB = 0.15;
export const SPIKE_SHARE = 0.05;
/** These weights take the opposite sign with FLIP_PROB (some people avoid dining streets or nightlife). */
export const FLIP_PROB = 0.1;
const FLIPPABLE: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "dining",
  "late_night",
  "connectedness",
]);

/** Archetype medians, percent of budget (hand-set starting values). */
export const ARCHETYPE_PERCENT: Readonly<Record<Archetype, Readonly<Record<FeatureKey, number>>>> =
  {
    student: {
      supermarkets: 3,
      dining: 2,
      konbini: 3,
      cuisine_variety: 1,
      late_night: 3,
      health: 1,
      green_space: 1,
      residential_calm: 1,
      road_rail_exposure: -1,
      bars: 2,
      dining_reach: 2,
      connectedness: 2,
      safety: 1,
      station_walk: -1,
    },
    young_professional: {
      supermarkets: 2,
      dining: 4,
      konbini: 3,
      cuisine_variety: 3,
      late_night: 3,
      health: 1,
      green_space: 2,
      residential_calm: 2,
      road_rail_exposure: -2,
      bars: 2,
      dining_reach: 3,
      connectedness: 3,
      safety: 1,
      station_walk: -1,
    },
    couple: {
      supermarkets: 4,
      dining: 4,
      konbini: 1,
      cuisine_variety: 3,
      late_night: 1,
      health: 2,
      green_space: 3,
      residential_calm: 3,
      road_rail_exposure: -3,
      bars: 0,
      dining_reach: 2,
      connectedness: 2,
      safety: 2,
      station_walk: -1,
    },
    family: {
      supermarkets: 5,
      dining: 2,
      konbini: 1,
      cuisine_variety: 1,
      late_night: 0.5,
      health: 4,
      green_space: 5,
      residential_calm: 5,
      road_rail_exposure: -4,
      bars: -3,
      dining_reach: 1,
      connectedness: 1,
      safety: 3,
      station_walk: -2,
    },
    remote_worker: {
      supermarkets: 4,
      dining: 4,
      konbini: 2,
      cuisine_variety: 2,
      late_night: 1,
      health: 2,
      green_space: 4,
      residential_calm: 4,
      road_rail_exposure: -4,
      bars: 0,
      dining_reach: 2,
      connectedness: 1,
      safety: 2,
      station_walk: -1,
    },
  };
/** Multiplier on the c_T median per archetype. */
export const ARCHETYPE_TIME_MULTIPLIER: Readonly<Record<Archetype, number>> = {
  student: 0.7,
  young_professional: 1.3,
  couple: 1.0,
  family: 1.0,
  remote_worker: 0.5,
};

const EITHER_SIGN: ReadonlySet<FeatureKey> = new Set<FeatureKey>(["bars"]);
/** The one parameter that can take either sign; every other one keeps its sign. */
const BARS_INDEX = FEATURE_OFFSET + FEATURE_KEYS.indexOf("bars");

/** Features drawn from their own stream, so adding them left every earlier draw of a seed unchanged. */
const LATE_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>(["safety"]);
const LATE_STREAM_SALT = 0x5afe7e11;
/** station_walk takes every draw (z, spike, sign) from its own stream, so the latent stream is unchanged too. */
const OWN_STREAM_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>(["station_walk"]);
const WALK_STREAM_SALT = 0x3a1c5eed;
/** Stream of the latent draws (affluence, appetite, spike and sign), so the earlier z draws of a seed are unchanged. */
const LATENT_STREAM_SALT = 0xaff1e7ce;

/** Shape of one sign-fixed weight's prior given the archetype: w = sign * |centre| * affluence * appetite? * spike? * exp(sigma z). */
interface WeightShape {
  centre: number;
  sigma: number;
  appetite: boolean;
  flipProb: number;
}

function weightShape(key: FeatureKey, percent: number, scale: number): WeightShape {
  const appetite = percent > 0;
  return {
    centre: scale * (percent / 100),
    sigma: appetite ? W_RESIDUAL_SIGMA : W_SIGMA,
    appetite,
    flipProb: FLIPPABLE.has(key) ? FLIP_PROB : 0,
  };
}

/** Index drawn from probabilities `probs` with one uniform. */
export function categorical(probs: readonly number[], u: number): number {
  let cum = 0;
  for (let k = 0; k < probs.length - 1; k++) {
    cum += probs[k]!;
    if (u < cum) return k;
  }
  return probs.length - 1;
}

/**
 * n weighted samples of theta, weights 1/n. Every yen parameter is a fraction
 * of `scale` and the draw order does not depend on it, so the same seed with a
 * different scale is a deterministic rescale. The archetype mix follows the
 * layout size when given.
 */
export const samplePrior: SamplePrior = (
  scale,
  seed,
  { n = DEFAULT_SAMPLES, layoutSqm, fitted } = {},
) => {
  const priors = fitted ?? HAND_SET_PRIORS;
  const layoutClass = layoutClassOf(layoutSqm);
  const mix = layoutClass === null ? null : priors.mix[layoutClass];
  const {
    affluence: affluenceShift,
    appetite: appetiteShift,
    timeValue: timeValueShift,
  } = priors.scaleShift;

  const rng = createRng(seed);
  const lateRng = createRng((seed ^ LATE_STREAM_SALT) >>> 0);
  const latent = createRng((seed ^ LATENT_STREAM_SALT) >>> 0);
  const walkRng = createRng((seed ^ WALK_STREAM_SALT) >>> 0);
  const drawStream = (key: FeatureKey): Rng => {
    if (OWN_STREAM_FEATURES.has(key)) return walkRng;
    if (LATE_FEATURES.has(key)) return lateRng;
    return rng;
  };
  const latentStream = (key: FeatureKey): Rng => (OWN_STREAM_FEATURES.has(key) ? walkRng : latent);

  const theta = new Float64Array(n * PARAM_COUNT);
  const archetype = new Uint8Array(n);
  const weights = new Float64Array(n).fill(n > 0 ? 1 / n : 0);
  for (let i = 0; i < n; i++) {
    const k = mix ? categorical(mix, rng.next()) : rng.int(ARCHETYPES.length);
    const name = ARCHETYPES[k]!;
    const percent = ARCHETYPE_PERCENT[name];
    const row = i * PARAM_COUNT;
    const affluence = latent.lognormal(affluenceShift, AFFLUENCE_SIGMA);
    const appetite = latent.lognormal(appetiteShift, APPETITE_SIGMA);
    archetype[i] = k;
    theta[row + C_T_INDEX] =
      (scale / C_T_DIVISOR) *
      ARCHETYPE_TIME_MULTIPLIER[name] *
      affluence *
      rng.lognormal(timeValueShift, C_T_SIGMA);
    for (let j = 0; j < FEATURE_KEYS.length; j++) {
      const key = FEATURE_KEYS[j]!;
      const draws = drawStream(key);
      const latentDraws = latentStream(key);
      const shape = weightShape(key, percent[key], scale);
      if (EITHER_SIGN.has(key)) {
        theta[row + FEATURE_OFFSET + j] =
          affluence * (shape.centre + BARS_SD_SHARE * scale * draws.normal());
        continue;
      }
      const z = draws.normal();
      const spike = latentDraws.next() < SPIKE_PROB ? SPIKE_SHARE : 1;
      const flip = latentDraws.next() < shape.flipProb ? -1 : 1;
      const factor = affluence * (shape.appetite ? appetite : 1) * spike * flip;
      theta[row + FEATURE_OFFSET + j] = shape.centre * factor * Math.exp(shape.sigma * z);
    }
    theta[row + LAMBDA_B_INDEX] = rng.lognormal(0, LAMBDA_B_SIGMA);
    theta[row + GAMMA_INDEX] = rng.lognormal(Math.log(GAMMA_MEDIAN), GAMMA_SIGMA);
    theta[row + AFFLUENCE_INDEX] = affluence;
    theta[row + APPETITE_INDEX] = appetite;
  }
  return { n, theta, archetype, weights, scale, priors: fitted };
};

/** ESS = 1 / sum of squared weights. */
export const effectiveSampleSize: EffectiveSampleSize = (weights) => {
  let s = 0;
  for (let i = 0; i < weights.length; i++) s += weights[i]! * weights[i]!;
  return s > 0 ? 1 / s : 0;
};

/**
 * Prior times every likelihood in the log:
 * pi_i proportional to prior_i * prod_e ((1 - eps_e) L_e(theta_i) + eps_e)^alpha_e,
 * eps_e = SOURCE_EPSILON[source] unless `epsilon` overrides it.
 * Accumulated as log weights and normalised once. Items are applied in id
 * order, so any log order gives bit-identical weights.
 */
export const replay: Replay = (prior, log, likelihood, epsilon) => {
  const n = prior.n;
  const logw = new Float64Array(n);
  for (let i = 0; i < n; i++) logw[i] = Math.log(prior.weights[i]!);
  addLogLikelihood(logw, prior, log, likelihood, epsilon);

  let max = -Infinity;
  for (let i = 0; i < n; i++) if (logw[i]! > max) max = logw[i]!;
  const weights = new Float64Array(n);
  if (!Number.isFinite(max)) {
    weights.set(prior.weights); // eps = 0 and everything ruled out: keep the prior
  } else {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(logw[i]! - max);
      weights[i] = w;
      sum += w;
    }
    for (let i = 0; i < n; i++) weights[i] = weights[i]! / sum;
  }
  return {
    n,
    theta: prior.theta,
    archetype: prior.archetype,
    weights,
    scale: prior.scale,
    priors: prior.priors,
  };
};

/** logw[i] += sum_e alpha_e log((1 - eps_e) L_e(theta_i) + eps_e), items in id order. */
function addLogLikelihood(
  logw: Float64Array,
  belief: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
): void {
  const ordered = [...log].sort((a, b) => compareIds(a.id, b.id));
  const out = new Float64Array(belief.n);
  for (const e of ordered) addItemLogLikelihood(logw, belief, e, likelihood, out, epsilon);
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
    logw[i] = logw[i]! + alpha * Math.log((1 - eps) * clamp01(out[i]!) + eps);
  }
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

/** Normalised weights from the prior weights times exp(logLik). */
export function weightsFromLogLikelihood(prior: Belief, logLik: Float64Array): Float64Array {
  const n = prior.n;
  const logw = new Float64Array(n);
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    logw[i] = Math.log(prior.weights[i]!) + logLik[i]!;
    if (logw[i]! > max) max = logw[i]!;
  }
  const w = new Float64Array(n);
  if (!Number.isFinite(max)) return w.fill(n > 0 ? 1 / n : 0);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += w[i] = Math.exp(logw[i]! - max);
  for (let i = 0; i < n; i++) w[i] = w[i]! / sum;
  return w;
}

/** Lapse rate of one item: by who produced it, text when unstated. */
export function itemEpsilon(e: { source?: EvidenceSource }): number {
  return SOURCE_EPSILON[e.source ?? "text"];
}

/** Rejuvenate when ESS falls below this share of n. */
export const REJUVENATE_ESS_SHARE = 0.25;
export const MH_STEPS = 2;
/** Random-walk step per parameter, as a share of its weighted sd in walk coordinates. */
export const MH_STEP_SHARE = 0.3;

/** ESS before any rejuvenation move; after one the weights are uniform and ESS would always read n. */
export function preMoveEss(belief: Belief): number {
  return belief.essBeforeMove ?? effectiveSampleSize(belief.weights);
}

/**
 * When the replayed weights have collapsed (ESS < n / 4), resample and
 * move the samples with MH_STEPS Metropolis-Hastings steps that leave the
 * posterior invariant. `belief` is replay(prior, log); `util` is the
 * noise-free utility of the prior samples, left untouched. Returns the moved
 * belief (uniform weights) with its own noise-free utilities, or the inputs
 * unchanged when ESS is fine. Deterministic in (seed, log length).
 * `priorLikelihood` stands in for the likelihood bound to util on the
 * prior samples, so a caller that keeps those rows does not recompute them;
 * the proposals' own likelihoods are always computed.
 *
 * Target: the posterior density over the ORIGINAL parameters theta given the
 * fixed archetype k, pi(theta) = p(theta | k) * prod_e ((1 - eps_e) L_e + eps_e)^alpha_e,
 * the same product replay weights by. Proposal: a Gaussian random walk on
 * log|theta_p| (sign kept) for every parameter but bars, and on theta itself
 * for bars. That walk is symmetric in log space, not in theta, so the
 * Hastings ratio carries the Jacobian: q(theta | theta') / q(theta' | theta)
 * = prod_p |theta'_p| / |theta_p|. Acceptance:
 * log a = log pi(theta') - log pi(theta) + sum_p (log|theta'_p| - log|theta_p|).
 */
export function rejuvenate(
  belief: Belief,
  prior: Belief,
  util: UtilityMatrix,
  log: readonly LoggedEvidence[],
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  priorLikelihood?: BoundLikelihood,
): { belief: Belief; util: UtilityMatrix } {
  const n = belief.n;
  const essBeforeMove = effectiveSampleSize(belief.weights);
  if (n === 0 || essBeforeMove >= REJUVENATE_ESS_SHARE * n) return { belief, util };

  const rng = createRng(moveSeed(seed, log.length));
  const step = walkSd(belief).map((sd) => MH_STEP_SHARE * sd);
  const logLik = new Float64Array(n);
  addLogLikelihood(logLik, prior, log, priorLikelihood ?? bindLikelihood(util, ctx, profile));

  // Systematic resampling: copies of prior samples carry their utility rows and log-likelihoods.
  const picks = systematicResample(belief.weights, rng.next());
  const nA = util.nAreas;
  const theta = new Float64Array(n * PARAM_COUNT);
  const archetype = new Uint8Array(n);
  const u = new Float32Array(n * nA);
  const curLik = new Float64Array(n);
  const curPrior = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const src = picks[i]!;
    theta.set(prior.theta.subarray(src * PARAM_COUNT, (src + 1) * PARAM_COUNT), i * PARAM_COUNT);
    archetype[i] = prior.archetype[src]!;
    u.set(util.u.subarray(src * nA, (src + 1) * nA), i * nA);
    curLik[i] = logLik[src]!;
  }
  const uniform = new Float64Array(n).fill(1 / n);
  const moved: Belief = {
    n,
    theta,
    archetype,
    weights: uniform,
    scale: prior.scale,
    rejuvenated: true,
    essBeforeMove,
    priors: prior.priors,
  };
  for (let i = 0; i < n; i++) curPrior[i] = logPriorDensity(moved, i);

  for (let s = 0; s < MH_STEPS; s++) {
    const proposal = new Float64Array(n * PARAM_COUNT);
    const logJacobian = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const row = i * PARAM_COUNT;
      for (let p = 0; p < PARAM_COUNT; p++) {
        const v = theta[row + p]!;
        const dz = step[p]! * rng.normal();
        if (p === BARS_INDEX) {
          proposal[row + p] = v + dz;
        } else {
          proposal[row + p] = v * Math.exp(dz); // log|v'| = log|v| + dz, sign kept
          logJacobian[i] = logJacobian[i]! + dz;
        }
      }
    }
    const proposed: Belief = {
      n,
      theta: proposal,
      archetype,
      weights: uniform,
      scale: prior.scale,
      priors: prior.priors,
    };
    const propUtil = noiseFreeUtilities(proposed, ctx, profile);
    const propLik = new Float64Array(n);
    addLogLikelihood(propLik, proposed, log, bindLikelihood(propUtil, ctx, profile));
    for (let i = 0; i < n; i++) {
      const propPrior = logPriorDensity(proposed, i);
      const logA = propLik[i]! + propPrior - curLik[i]! - curPrior[i]! + logJacobian[i]!;
      if (!(Math.log(rng.next()) < logA)) continue; // NaN rejects
      theta.set(proposal.subarray(i * PARAM_COUNT, (i + 1) * PARAM_COUNT), i * PARAM_COUNT);
      u.set(propUtil.u.subarray(i * nA, (i + 1) * nA), i * nA);
      curLik[i] = propLik[i]!;
      curPrior[i] = propPrior;
    }
  }

  return {
    belief: moved,
    util: {
      u,
      nSamples: n,
      nAreas: nA,
      noisy: { areaIdx: new Int32Array(0), u: new Float32Array(0) },
    },
  };
}

/** Seed of the resampling and move stream: one per (session seed, log length). */
function moveSeed(seed: number, logLength: number): number {
  return (Math.imul(seed ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(logLength + 1, 0x85ebca6b)) >>> 0;
}

/** Indices of n draws by systematic resampling: one uniform offset u0 in [0, 1), points (k + u0) / n. */
function systematicResample(weights: Float64Array, u0: number): Uint32Array {
  const n = weights.length;
  let total = 0;
  for (let i = 0; i < n; i++) total += weights[i]!;
  const picks = new Uint32Array(n);
  let cum = weights[0]! / total;
  let src = 0;
  for (let k = 0; k < n; k++) {
    const point = (k + u0) / n;
    while (cum < point && src < n - 1) cum += weights[++src]! / total;
    picks[k] = src;
  }
  return picks;
}

/** A parameter in the random walk's coordinates: log|theta|, except for bars. */
function walkCoordinate(v: number, p: number): number {
  return p === BARS_INDEX ? v : Math.log(Math.abs(v));
}

/** Weighted sd of each parameter in the random walk's coordinates. */
function walkSd(belief: Belief): number[] {
  const mean = new Float64Array(PARAM_COUNT);
  const sq = new Float64Array(PARAM_COUNT);
  let total = 0;
  for (let i = 0; i < belief.n; i++) {
    const w = belief.weights[i]!;
    total += w;
    for (let p = 0; p < PARAM_COUNT; p++) {
      const v = belief.theta[i * PARAM_COUNT + p]!;
      const x = walkCoordinate(v, p);
      mean[p] = mean[p]! + w * x;
      sq[p] = sq[p]! + w * x * x;
    }
  }
  return Array.from(mean, (m, p) => {
    const mu = m / total;
    return Math.sqrt(Math.max(0, sq[p]! / total - mu * mu));
  });
}

/** log of the lognormal density of |x| at median `median` (x and median of one sign): density over x, not log x. */
function logLognormal(x: number, median: number, sigma: number): number {
  const lx = Math.log(Math.abs(x));
  const d = lx - Math.log(Math.abs(median));
  return -lx - (d * d) / (2 * sigma * sigma);
}

/** log(e^a + e^b) without overflow. */
function logAddExp(a: number, b: number): number {
  const m = Math.max(a, b);
  return m === -Infinity ? -Infinity : m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

/**
 * log p(w | affluence, appetite) of one sign-fixed weight: a mixture over
 * sign (kept with 1 - flipProb) and spike/slab, each a lognormal in |w|
 * sharing sigma, so the dropped constants are the same for every sample.
 */
function logWeightDensity(
  v: number,
  shape: WeightShape,
  affluence: number,
  appetite: number,
): number {
  const sameSign = Math.sign(v) === Math.sign(shape.centre);
  const pSign = sameSign ? 1 - shape.flipProb : shape.flipProb;
  if (!(pSign > 0)) return -Infinity;
  const median = Math.abs(shape.centre) * affluence * (shape.appetite ? appetite : 1);
  const slab = Math.log(1 - SPIKE_PROB) + logLognormal(v, median, shape.sigma);
  const spike = Math.log(SPIKE_PROB) + logLognormal(v, median * SPIKE_SHARE, shape.sigma);
  return Math.log(pSign) + logAddExp(slab, spike);
}

/**
 * log p(theta_i | archetype_i) over the original parameters, up to a constant
 * that depends only on the archetype and scale (the archetype never moves).
 * Mirrors samplePrior: p(affluence) p(appetite) p(c_T | affluence)
 * prod_j p(w_j | affluence, appetite) p(lambda_B) p(gamma).
 */
export function logPriorDensity(belief: Belief, i: number): number {
  const scale = belief.scale;
  const name = ARCHETYPES[belief.archetype[i]!]!;
  const percent = ARCHETYPE_PERCENT[name];
  const row = i * PARAM_COUNT;
  const th = belief.theta;
  const affluence = th[row + AFFLUENCE_INDEX]!;
  const appetite = th[row + APPETITE_INDEX]!;
  const shift = (belief.priors ?? HAND_SET_PRIORS).scaleShift;
  let lp =
    logLognormal(affluence, Math.exp(shift.affluence), AFFLUENCE_SIGMA) +
    logLognormal(appetite, Math.exp(shift.appetite), APPETITE_SIGMA);
  lp += logLognormal(
    th[row + C_T_INDEX]!,
    (scale / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[name] * affluence * Math.exp(shift.timeValue),
    C_T_SIGMA,
  );
  for (let j = 0; j < FEATURE_KEYS.length; j++) {
    const key = FEATURE_KEYS[j]!;
    const shape = weightShape(key, percent[key], scale);
    const v = th[row + FEATURE_OFFSET + j]!;
    if (EITHER_SIGN.has(key)) {
      const d = (v - affluence * shape.centre) / (affluence * BARS_SD_SHARE * scale);
      lp -= (d * d) / 2 + Math.log(affluence); // the sd scales with affluence, so its log is not a constant
    } else {
      lp += logWeightDensity(v, shape, affluence, appetite);
    }
  }
  lp += logLognormal(th[row + LAMBDA_B_INDEX]!, 1, LAMBDA_B_SIGMA);
  lp += logLognormal(th[row + GAMMA_INDEX]!, GAMMA_MEDIAN, GAMMA_SIGMA);
  return lp;
}

/** Weighted median of one parameter. */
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

/** The value paramWidths measures: log|theta_p|, theta_p for bars (sign-flipped and spike draws sort by magnitude). */
function widthValues(belief: Belief, p: number): Float64Array {
  const v = new Float64Array(belief.n);
  for (let i = 0; i < belief.n; i++) {
    const x = belief.theta[i * PARAM_COUNT + p]!;
    v[i] = p === BARS_INDEX ? x : Math.log(Math.abs(x) || Number.MIN_VALUE);
  }
  return v;
}

/** 1 - mean over the yen parameters of posterior width / prior width, each ratio capped at 1; 0 without prior widths. */
export function informationShare(belief: Belief, priorWidths: Float64Array): number {
  if (priorWidths.length === 0) return 0;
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
export const summarizeBelief: SummarizeBelief = (belief, essFloor = DEFAULT_ESS_FLOOR) => {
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
};

/**
 * The parameter that most distinguishes the samples in `mask` from all
 * samples: largest |mean within - mean overall| / overall sd. ratio is
 * mean within / mean overall (0 when the overall mean is 0).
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

/** Clamps a likelihood to [0, 1]; NaN becomes 0, so the lapse floor alone applies. */
export function clamp01(l: number): number {
  if (l > 1) return 1;
  if (l > 0) return l;
  return 0;
}

/** Orders evidence ids by code unit, so any log order gives the same replay. */
export function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Whether area `a` has a finite utility; unreachable areas and ones with missing data do not. */
export function isScorable(util: UtilityMatrix, a: number): boolean {
  return util.nSamples > 0 && Number.isFinite(util.u[a]!);
}

/** Indices of the areas flagged in `flags`, ascending. */
export function flaggedAreas(flags: Uint8Array): number[] {
  const out: number[] = [];
  for (let a = 0; a < flags.length; a++) if (flags[a]) out.push(a);
  return out;
}

/** Weighted expected noise-free utility per area. */
export function expectedUtility(util: UtilityMatrix, weights: Float64Array): Float64Array {
  const nA = util.nAreas;
  const eu = new Float64Array(nA);
  for (let i = 0; i < util.nSamples; i++) {
    const w = weights[i]!;
    if (w === 0) continue;
    const row = i * nA;
    for (let a = 0; a < nA; a++) eu[a] = eu[a]! + w * util.u[row + a]!;
  }
  return eu;
}

/** Feasible areas with the highest expected noise-free utility, at most `top`; `eu` when the caller already has it. */
export function topFeasible(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  top: number,
  eu = expectedUtility(util, weights),
): number[] {
  const idx: number[] = [];
  for (let a = 0; a < util.nAreas; a++) if (feasible[a] && Number.isFinite(eu[a]!)) idx.push(a);
  idx.sort((x, y) => eu[y]! - eu[x]! || x - y);
  return idx.slice(0, top);
}

/** For each sample, the candidate area with the highest noise-free utility (the first on a tie); -1 when none is finite. */
export function bestPerSample(util: UtilityMatrix, candidates: readonly number[]): Int32Array {
  const best = new Int32Array(util.nSamples).fill(-1);
  for (let i = 0; i < util.nSamples; i++) {
    let max = -Infinity;
    for (const a of candidates) {
      const v = util.u[i * util.nAreas + a]!;
      if (v > max) {
        max = v;
        best[i] = a;
      }
    }
  }
  return best;
}

/** 1 for the samples whose best area is `a`, else 0. */
export function maskOf(winners: Int32Array, a: number): Uint8Array {
  const mask = new Uint8Array(winners.length);
  for (let i = 0; i < winners.length; i++) mask[i] = winners[i] === a ? 1 : 0;
  return mask;
}
