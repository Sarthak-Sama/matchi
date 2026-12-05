// The prior over the person: archetypes, parameter distributions, sampling and
// the log density the rejuvenation move needs (docs/plans/engine-spec.md,
// "The belief about the person"). Seeded; no DB, no model.
import { DEFAULTS } from './defaults.js';
import { createRng } from './rng.js';
import {
  AFFLUENCE_INDEX,
  APPETITE_INDEX,
  ARCHETYPES,
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  type Archetype,
  type Belief,
  type FeatureKey,
  type Rng,
} from './types.js';

/** c_T median = scale / 133 (rent a third of pay, 160 paid hours, time at 40% of hourly pay). */
export const C_T_DIVISOR = 133;
const C_T_SIGMA = 0.7;
/** Marginal log-sd of a feature weight before affluence. */
const W_SIGMA = 0.8;
/** Standard deviation of the either-sign weight (bars), as a share of scale. */
const BARS_SD_SHARE = 0.03;
const LAMBDA_B_SIGMA = 0.7;
const GAMMA_MEDIAN = 3;
const GAMMA_SIGMA = 0.5;

/** Latent affluence multiplies every yen parameter (c_T and the weights): a tight budget with high affluence values time and amenities more. */
const AFFLUENCE_SIGMA = 0.5;
/** Shared amenity appetite on every positive-sign weight, so the weights are correlated. */
const APPETITE_SIGMA = 0.4;
/** Residual log-sd of an appetite weight, so its marginal spread stays W_SIGMA. */
const W_RESIDUAL_SIGMA = Math.sqrt(W_SIGMA * W_SIGMA - APPETITE_SIGMA * APPETITE_SIGMA);
/** Spike and slab: with this probability a weight is "don't care", its centre times SPIKE_SHARE. */
const SPIKE_PROB = 0.15;
const SPIKE_SHARE = 0.05;
/** Some weights take the opposite sign with this probability (some people avoid dining streets or nightlife). */
const FLIP_PROB = 0.1;
const FLIPPABLE: ReadonlySet<FeatureKey> = new Set<FeatureKey>(['dining', 'late_night', 'connectedness']);

/** Archetype medians, percent of budget, in FEATURE_KEYS order. Hand-set starting values. */
const ARCHETYPE_PERCENT: Readonly<Record<Archetype, Readonly<Record<FeatureKey, number>>>> = {
  student: { supermarkets: 3, dining: 2, konbini: 3, cuisine_variety: 1, late_night: 3, health: 1, green_space: 1, residential_calm: 1, road_rail_exposure: -1, bars: 2, dining_reach: 2, connectedness: 2, safety: 1, station_walk: -1 },
  young_professional: { supermarkets: 2, dining: 4, konbini: 3, cuisine_variety: 3, late_night: 3, health: 1, green_space: 2, residential_calm: 2, road_rail_exposure: -2, bars: 2, dining_reach: 3, connectedness: 3, safety: 1, station_walk: -1 },
  couple: { supermarkets: 4, dining: 4, konbini: 1, cuisine_variety: 3, late_night: 1, health: 2, green_space: 3, residential_calm: 3, road_rail_exposure: -3, bars: 0, dining_reach: 2, connectedness: 2, safety: 2, station_walk: -1 },
  family: { supermarkets: 5, dining: 2, konbini: 1, cuisine_variety: 1, late_night: 0.5, health: 4, green_space: 5, residential_calm: 5, road_rail_exposure: -4, bars: -3, dining_reach: 1, connectedness: 1, safety: 3, station_walk: -2 },
  remote_worker: { supermarkets: 4, dining: 4, konbini: 2, cuisine_variety: 2, late_night: 1, health: 2, green_space: 4, residential_calm: 4, road_rail_exposure: -4, bars: 0, dining_reach: 2, connectedness: 1, safety: 2, station_walk: -1 },
};
/** Multiplier on the c_T median per archetype. */
const ARCHETYPE_TIME_MULTIPLIER: Readonly<Record<Archetype, number>> = {
  student: 0.7,
  young_professional: 1.3,
  couple: 1.0,
  family: 1.0,
  remote_worker: 0.5,
};

/** Layout size classes by mid size: one-room (1R, 1K), mid (1DK, 1LDK), large (2K/2DK and up). */
const ONE_ROOM_MAX_SQM = 25;
const MID_MAX_SQM = 40;
type LayoutClass = 'one_room' | 'mid' | 'large';
/** Archetype probabilities per layout class, in ARCHETYPES order (hand-set: who rents what size). */
const ARCHETYPE_PRIOR_BY_LAYOUT: Readonly<Record<LayoutClass, readonly number[]>> = {
  one_room: [0.35, 0.4, 0.05, 0.02, 0.18],
  mid: [0.1, 0.3, 0.3, 0.1, 0.2],
  large: [0.03, 0.1, 0.3, 0.42, 0.15],
};

function layoutClass(layoutSqm: number): LayoutClass {
  if (layoutSqm <= ONE_ROOM_MAX_SQM) return 'one_room';
  if (layoutSqm <= MID_MAX_SQM) return 'mid';
  return 'large';
}

/** Archetype probabilities for a layout size; null (uniform) when the layout is unknown. */
function archetypePrior(layoutSqm: number | undefined): readonly number[] | null {
  if (layoutSqm === undefined || !Number.isFinite(layoutSqm)) return null;
  return ARCHETYPE_PRIOR_BY_LAYOUT[layoutClass(layoutSqm)];
}

/**
 * Some features draw from streams of their own, so adding them left every
 * earlier draw of a seed unchanged: safety from the late stream, station_walk
 * (with its spike and sign draws) from the walk stream. The latent draws
 * (affluence, appetite, spike, sign) have their own stream for the same reason.
 */
const LATE_STREAM_SALT = 0x5afe7e11;
const WALK_STREAM_SALT = 0x3a1c5eed;
const LATENT_STREAM_SALT = 0xaff1e7ce;

type StreamName = 'main' | 'late' | 'walk' | 'latent';

interface FeaturePrior {
  /** The one parameter that can take either sign (bars); every other one keeps its sign. */
  eitherSign: boolean;
  flipProb: number;
  normalStream: StreamName;
  latentStream: StreamName;
}

function normalStreamOf(key: FeatureKey): StreamName {
  if (key === 'station_walk') return 'walk';
  if (key === 'safety') return 'late';
  return 'main';
}

const FEATURE_PRIORS: readonly FeaturePrior[] = FEATURE_KEYS.map((key) => ({
  eitherSign: key === 'bars',
  flipProb: FLIPPABLE.has(key) ? FLIP_PROB : 0,
  normalStream: normalStreamOf(key),
  latentStream: key === 'station_walk' ? 'walk' : 'latent',
}));

/** Shape of one sign-fixed weight's prior given the archetype: w = sign * |centre| * affluence * appetite? * spike? * exp(sigma z). */
interface WeightShape {
  centre: number;
  sigma: number;
  appetite: boolean;
  flipProb: number;
}

function archetypeShapes(archetype: Archetype, scale: number): WeightShape[] {
  const percent = ARCHETYPE_PERCENT[archetype];
  return FEATURE_KEYS.map((key, j) => {
    const appetite = percent[key] > 0;
    return {
      centre: scale * (percent[key] / 100),
      sigma: appetite ? W_RESIDUAL_SIGMA : W_SIGMA,
      appetite,
      flipProb: FEATURE_PRIORS[j]!.flipProb,
    };
  });
}

/** Index drawn from probabilities `probs` with one uniform. */
function categorical(probs: readonly number[], u: number): number {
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
 * different scale is a deterministic rescale. The archetype mix follows
 * `layoutSqm` when given; unknown gives a uniform mix.
 */
export function samplePrior(scale: number, seed: number, n = DEFAULTS.samples, layoutSqm?: number): Belief {
  const rng = createRng(seed);
  const streams: Record<StreamName, Rng> = {
    main: rng,
    late: createRng((seed ^ LATE_STREAM_SALT) >>> 0),
    walk: createRng((seed ^ WALK_STREAM_SALT) >>> 0),
    latent: createRng((seed ^ LATENT_STREAM_SALT) >>> 0),
  };
  const mix = archetypePrior(layoutSqm);
  const shapes = ARCHETYPES.map((name) => archetypeShapes(name, scale));
  const theta = new Float64Array(n * PARAM_COUNT);
  const archetype = new Uint8Array(n);
  const weights = new Float64Array(n).fill(n > 0 ? 1 / n : 0);
  for (let i = 0; i < n; i++) {
    const k = mix ? categorical(mix, rng.next()) : rng.int(ARCHETYPES.length);
    const name = ARCHETYPES[k]!;
    const row = i * PARAM_COUNT;
    const affluence = streams.latent.lognormal(0, AFFLUENCE_SIGMA);
    const appetite = streams.latent.lognormal(0, APPETITE_SIGMA);
    archetype[i] = k;
    theta[row + C_T_INDEX] = (scale / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[name] * affluence * rng.lognormal(0, C_T_SIGMA);
    for (let j = 0; j < FEATURE_KEYS.length; j++) {
      const feature = FEATURE_PRIORS[j]!;
      const shape = shapes[k]![j]!;
      const normals = streams[feature.normalStream];
      if (feature.eitherSign) {
        theta[row + FEATURE_OFFSET + j] = affluence * (shape.centre + BARS_SD_SHARE * scale * normals.normal());
        continue;
      }
      const latent = streams[feature.latentStream];
      const z = normals.normal();
      const spike = latent.next() < SPIKE_PROB ? SPIKE_SHARE : 1;
      const flip = latent.next() < shape.flipProb ? -1 : 1;
      const factor = affluence * (shape.appetite ? appetite : 1) * spike * flip;
      theta[row + FEATURE_OFFSET + j] = shape.centre * factor * Math.exp(shape.sigma * z);
    }
    theta[row + LAMBDA_B_INDEX] = rng.lognormal(0, LAMBDA_B_SIGMA);
    theta[row + GAMMA_INDEX] = rng.lognormal(Math.log(GAMMA_MEDIAN), GAMMA_SIGMA);
    theta[row + AFFLUENCE_INDEX] = affluence;
    theta[row + APPETITE_INDEX] = appetite;
  }
  return { n, theta, archetype, weights, scale };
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
function logWeightDensity(v: number, shape: WeightShape, affluence: number, appetite: number): number {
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
  const shapes = archetypeShapes(name, scale);
  const row = i * PARAM_COUNT;
  const th = belief.theta;
  const affluence = th[row + AFFLUENCE_INDEX]!;
  const appetite = th[row + APPETITE_INDEX]!;
  let lp = logLognormal(affluence, 1, AFFLUENCE_SIGMA) + logLognormal(appetite, 1, APPETITE_SIGMA);
  lp += logLognormal(th[row + C_T_INDEX]!, (scale / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[name] * affluence, C_T_SIGMA);
  for (let j = 0; j < FEATURE_KEYS.length; j++) {
    const shape = shapes[j]!;
    const v = th[row + FEATURE_OFFSET + j]!;
    if (FEATURE_PRIORS[j]!.eitherSign) {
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
