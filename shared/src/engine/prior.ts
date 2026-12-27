import { ARCHETYPE_PERCENT_OF_BUDGET, ARCHETYPE_TIME_MULTIPLIER } from "./archetype-priors.js";
import { fillHomePrior } from "./home-priors.js";
import { DEFAULTS } from "./defaults.js";
import { HAND_SET_PRIORS, layoutClassOf } from "./priors.js";
import { createRng } from "./rng.js";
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
  type SamplePriorOptions,
} from "./types.js";

export const C_T_DIVISOR = 133;
export const C_T_SIGMA = 0.7;
export const AFFLUENCE_SIGMA = 0.5;
export const APPETITE_SIGMA = 0.4;
const W_SIGMA = 0.8;
const W_RESIDUAL_SIGMA = Math.sqrt(W_SIGMA * W_SIGMA - APPETITE_SIGMA * APPETITE_SIGMA);
const BARS_SD_SHARE = 0.03;
const LAMBDA_B_SIGMA = 0.7;
const GAMMA_MEDIAN = 3;
const GAMMA_SIGMA = 0.5;
const SPIKE_PROB = 0.15;
const SPIKE_SHARE = 0.05;
const FLIP_PROB = 0.1;
const FLIPPABLE: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "dining",
  "late_night",
  "connectedness",
]);

// Features added later draw from streams of their own so every earlier draw of a seed is unchanged.
const LATE_STREAM_SALT = 0x5afe7e11;
const WALK_STREAM_SALT = 0x3a1c5eed;
const LATENT_STREAM_SALT = 0xaff1e7ce;

type StreamName = "main" | "late" | "walk" | "latent";
type Streams = Record<StreamName, Rng>;

interface FeaturePrior {
  eitherSign: boolean;
  flipProb: number;
  normalStream: StreamName;
  latentStream: StreamName;
}

function normalStreamOf(key: FeatureKey): StreamName {
  if (key === "station_walk") return "walk";
  if (key === "safety") return "late";
  return "main";
}

const FEATURE_PRIORS: readonly FeaturePrior[] = FEATURE_KEYS.map((key) => ({
  eitherSign: key === "bars",
  flipProb: FLIPPABLE.has(key) ? FLIP_PROB : 0,
  normalStream: normalStreamOf(key),
  latentStream: key === "station_walk" ? "walk" : "latent",
}));

interface WeightShape {
  centre: number;
  sigma: number;
  appetite: boolean;
  flipProb: number;
}

function archetypeShapes(archetype: Archetype, scale: number): WeightShape[] {
  const percent = ARCHETYPE_PERCENT_OF_BUDGET[archetype];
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

export function categorical(probs: readonly number[], u: number): number {
  let cumulative = 0;
  for (let k = 0; k < probs.length - 1; k++) {
    cumulative += probs[k]!;
    if (u < cumulative) return k;
  }
  return probs.length - 1;
}

function createStreams(seed: number): Streams {
  return {
    main: createRng(seed),
    late: createRng((seed ^ LATE_STREAM_SALT) >>> 0),
    walk: createRng((seed ^ WALK_STREAM_SALT) >>> 0),
    latent: createRng((seed ^ LATENT_STREAM_SALT) >>> 0),
  };
}

function drawEitherSignWeight(
  shape: WeightShape,
  affluence: number,
  scale: number,
  normals: Rng,
): number {
  return affluence * (shape.centre + BARS_SD_SHARE * scale * normals.normal());
}

function drawSignedWeight(
  shape: WeightShape,
  feature: FeaturePrior,
  streams: Streams,
  affluence: number,
  appetite: number,
): number {
  const latent = streams[feature.latentStream];
  const z = streams[feature.normalStream].normal();
  const spike = latent.next() < SPIKE_PROB ? SPIKE_SHARE : 1;
  const flip = latent.next() < shape.flipProb ? -1 : 1;
  const factor = affluence * (shape.appetite ? appetite : 1) * spike * flip;
  return shape.centre * factor * Math.exp(shape.sigma * z);
}

export function samplePrior(
  scale: number,
  seed: number,
  { n = DEFAULTS.samples, layoutSqm, fitted, savingMean }: SamplePriorOptions = {},
): Belief {
  const streams = createStreams(seed);
  const rng = streams.main;
  const priors = fitted ?? HAND_SET_PRIORS;
  const layoutClass = layoutClassOf(layoutSqm);
  const mix = layoutClass === null ? null : priors.mix[layoutClass];
  const shift = priors.scaleShift;
  const shapes = ARCHETYPES.map((name) => archetypeShapes(name, scale));
  const theta = new Float64Array(n * PARAM_COUNT);
  const archetype = new Uint8Array(n);
  const weights = new Float64Array(n).fill(n > 0 ? 1 / n : 0);
  for (let i = 0; i < n; i++) {
    const archetypeIndex = mix ? categorical(mix, rng.next()) : rng.int(ARCHETYPES.length);
    const name = ARCHETYPES[archetypeIndex]!;
    const row = i * PARAM_COUNT;
    const affluence = streams.latent.lognormal(shift.affluence, AFFLUENCE_SIGMA);
    const appetite = streams.latent.lognormal(shift.appetite, APPETITE_SIGMA);
    archetype[i] = archetypeIndex;
    theta[row + C_T_INDEX] =
      (scale / C_T_DIVISOR) *
      ARCHETYPE_TIME_MULTIPLIER[name] *
      affluence *
      rng.lognormal(shift.timeValue, C_T_SIGMA);
    for (let j = 0; j < FEATURE_KEYS.length; j++) {
      const feature = FEATURE_PRIORS[j]!;
      const shape = shapes[archetypeIndex]![j]!;
      theta[row + FEATURE_OFFSET + j] = feature.eitherSign
        ? drawEitherSignWeight(shape, affluence, scale, streams[feature.normalStream])
        : drawSignedWeight(shape, feature, streams, affluence, appetite);
    }
    theta[row + LAMBDA_B_INDEX] = rng.lognormal(0, LAMBDA_B_SIGMA);
    theta[row + GAMMA_INDEX] = rng.lognormal(Math.log(GAMMA_MEDIAN), GAMMA_SIGMA);
    theta[row + AFFLUENCE_INDEX] = affluence;
    theta[row + APPETITE_INDEX] = appetite;
  }
  fillHomePrior(theta, n, scale, seed, savingMean, fitted?.homeShift);
  return { n, theta, archetype, weights, scale, priors: fitted, savingMean };
}

function logLognormal(x: number, median: number, sigma: number): number {
  const logX = Math.log(Math.abs(x));
  const distance = logX - Math.log(Math.abs(median));
  return -logX - (distance * distance) / (2 * sigma * sigma);
}

function logAddExp(a: number, b: number): number {
  const max = Math.max(a, b);
  return max === -Infinity ? -Infinity : max + Math.log(Math.exp(a - max) + Math.exp(b - max));
}

function logWeightDensity(
  weight: number,
  shape: WeightShape,
  affluence: number,
  appetite: number,
): number {
  const sameSign = Math.sign(weight) === Math.sign(shape.centre);
  const signProbability = sameSign ? 1 - shape.flipProb : shape.flipProb;
  if (!(signProbability > 0)) return -Infinity;
  const median = Math.abs(shape.centre) * affluence * (shape.appetite ? appetite : 1);
  const slab = Math.log(1 - SPIKE_PROB) + logLognormal(weight, median, shape.sigma);
  const spike = Math.log(SPIKE_PROB) + logLognormal(weight, median * SPIKE_SHARE, shape.sigma);
  return Math.log(signProbability) + logAddExp(slab, spike);
}

export function logPriorDensity(belief: Belief, i: number): number {
  const scale = belief.scale;
  const name = ARCHETYPES[belief.archetype[i]!]!;
  const shapes = archetypeShapes(name, scale);
  const row = i * PARAM_COUNT;
  const theta = belief.theta;
  const affluence = theta[row + AFFLUENCE_INDEX]!;
  const appetite = theta[row + APPETITE_INDEX]!;
  const shift = (belief.priors ?? HAND_SET_PRIORS).scaleShift;
  let logPrior =
    logLognormal(affluence, Math.exp(shift.affluence), AFFLUENCE_SIGMA) +
    logLognormal(appetite, Math.exp(shift.appetite), APPETITE_SIGMA);
  logPrior += logLognormal(
    theta[row + C_T_INDEX]!,
    (scale / C_T_DIVISOR) * ARCHETYPE_TIME_MULTIPLIER[name] * affluence * Math.exp(shift.timeValue),
    C_T_SIGMA,
  );
  for (let j = 0; j < FEATURE_KEYS.length; j++) {
    const shape = shapes[j]!;
    const weight = theta[row + FEATURE_OFFSET + j]!;
    if (FEATURE_PRIORS[j]!.eitherSign) {
      const distance = (weight - affluence * shape.centre) / (affluence * BARS_SD_SHARE * scale);
      logPrior -= (distance * distance) / 2 + Math.log(affluence);
    } else {
      logPrior += logWeightDensity(weight, shape, affluence, appetite);
    }
  }
  logPrior += logLognormal(theta[row + LAMBDA_B_INDEX]!, 1, LAMBDA_B_SIGMA);
  logPrior += logLognormal(theta[row + GAMMA_INDEX]!, GAMMA_MEDIAN, GAMMA_SIGMA);
  return logPrior;
}
