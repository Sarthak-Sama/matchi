import { clampUnit } from "./evidence.js";
import {
  SOURCE_EPSILON,
  STRENGTH_ALPHA,
  type Belief,
  type BoundLikelihood,
  type EvidenceSource,
  type LoggedEvidence,
} from "./types.js";

export function effectiveSampleSize(weights: Float64Array): number {
  let sumOfSquares = 0;
  for (let i = 0; i < weights.length; i++) sumOfSquares += weights[i]! * weights[i]!;
  return sumOfSquares > 0 ? 1 / sumOfSquares : 0;
}

export function itemEpsilon(item: { source?: EvidenceSource }): number {
  return SOURCE_EPSILON[item.source ?? "text"];
}

export function preMoveEss(belief: Belief): number {
  return belief.essBeforeMove ?? effectiveSampleSize(belief.weights);
}

function compareIds(a: LoggedEvidence, b: LoggedEvidence): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function normalizeLogWeights(logWeights: Float64Array, fallback: Float64Array): Float64Array {
  const count = logWeights.length;
  let max = -Infinity;
  for (let i = 0; i < count; i++) if (logWeights[i]! > max) max = logWeights[i]!;
  const weights = new Float64Array(count);
  if (!Number.isFinite(max)) {
    weights.set(fallback);
    return weights;
  }
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const weight = Math.exp(logWeights[i]! - max);
    weights[i] = weight;
    sum += weight;
  }
  for (let i = 0; i < count; i++) weights[i] = weights[i]! / sum;
  return weights;
}

function addItemLogLikelihood(
  logWeights: Float64Array,
  belief: Belief,
  item: LoggedEvidence,
  likelihood: BoundLikelihood,
  scratch: Float64Array,
  epsilon?: number,
): void {
  scratch.fill(0);
  likelihood(item, belief, scratch);
  const alpha = STRENGTH_ALPHA[item.strength ?? "normal"] ?? 1;
  const lapse = epsilon ?? itemEpsilon(item);
  for (let i = 0; i < belief.n; i++) {
    logWeights[i] = logWeights[i]! + alpha * Math.log((1 - lapse) * clampUnit(scratch[i]!) + lapse);
  }
}

// Items are applied in id order so any log order gives bit-identical weights.
export function addLogLikelihood(
  logWeights: Float64Array,
  belief: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
): void {
  const ordered = [...log].sort(compareIds);
  const scratch = new Float64Array(belief.n);
  for (const item of ordered) {
    addItemLogLikelihood(logWeights, belief, item, likelihood, scratch, epsilon);
  }
}

export function replay(
  prior: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
): Belief {
  const logWeights = new Float64Array(prior.n);
  for (let i = 0; i < prior.n; i++) logWeights[i] = Math.log(prior.weights[i]!);
  addLogLikelihood(logWeights, prior, log, likelihood, epsilon);
  const weights = normalizeLogWeights(logWeights, prior.weights);
  return {
    n: prior.n,
    theta: prior.theta,
    archetype: prior.archetype,
    weights,
    scale: prior.scale,
    priors: prior.priors,
    savingMean: prior.savingMean,
  };
}

export function itemLogLikelihoods(
  belief: Belief,
  items: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
): Float64Array[] {
  const scratch = new Float64Array(belief.n);
  return items.map((item) => {
    const row = new Float64Array(belief.n);
    addItemLogLikelihood(row, belief, item, likelihood, scratch);
    return row;
  });
}

export function weightsFromLogLikelihood(prior: Belief, logLik: Float64Array): Float64Array {
  const count = prior.n;
  const logWeights = new Float64Array(count);
  for (let i = 0; i < count; i++) logWeights[i] = Math.log(prior.weights[i]!) + logLik[i]!;
  const uniform = new Float64Array(count).fill(count > 0 ? 1 / count : 0);
  return normalizeLogWeights(logWeights, uniform);
}
