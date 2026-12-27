import { preMoveEss } from "./belief.js";
import { DEFAULTS } from "./defaults.js";
import {
  AFFLUENCE_INDEX,
  BARS_INDEX,
  C_T_INDEX,
  GAMMA_INDEX,
  HOME_OFFSET,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  PARAM_KEYS,
  SAVING_INDEX,
  type Belief,
  type BeliefSummary,
  type ParamKey,
  type ParamSummary,
} from "./types.js";

const BAND_QUANTILES = [0.1, 0.9] as const;
const SUMMARY_QUANTILES = [0.1, 0.5, 0.9] as const;
const QUANTILE_TOLERANCE = 1e-12;

export interface DistinguishingParam {
  param: ParamKey;
  direction: "higher" | "lower";
  weight: number;
  ratio: number;
}

export function weightedMedian(belief: Belief, param: number): number {
  return weightedQuantiles(belief, param, [0.5])[0]!;
}

function weightedQuantiles(belief: Belief, param: number, levels: readonly number[]): number[] {
  const values = new Float64Array(belief.n);
  for (let i = 0; i < belief.n; i++) values[i] = belief.theta[i * PARAM_COUNT + param]!;
  return fastQuantiles(values, belief.weights, levels);
}

function fastQuantiles(
  values: Float64Array,
  weights: Float64Array,
  levels: readonly number[],
): number[] {
  const count = values.length;
  const sorted = Float64Array.from(values).sort();
  const weightAtRank = new Float64Array(count);
  const rankOf = rankerOf(sorted);
  let total = 0;
  for (let i = 0; i < count; i++) {
    const rank = rankOf(values[i]!);
    weightAtRank[rank] = weightAtRank[rank]! + weights[i]!;
    total += weights[i]!;
  }
  const quantiles = levels.map(() => (count > 0 ? sorted[count - 1]! : NaN));
  let cumulative = 0;
  let next = 0;
  for (let rank = 0; rank < count && next < levels.length; rank++) {
    cumulative += weightAtRank[rank]!;
    while (next < levels.length && cumulative >= levels[next]! * total - QUANTILE_TOLERANCE) {
      quantiles[next++] = sorted[rank]!;
    }
  }
  return quantiles;
}

// The first place a value has among the sorted ones. The range is cut into as many equal steps as
// there are values, so that little is left to search within one.
function rankerOf(sorted: Float64Array): (value: number) => number {
  const count = sorted.length;
  const min = sorted[0]!;
  const range = sorted[count - 1]! - min;
  const stepsPerUnit = count / range;
  if (!(range > 0 && Number.isFinite(range) && Number.isFinite(stepsPerUnit))) {
    return (value) => lowerBound(sorted, value, 0, count);
  }
  const stepOf = (value: number): number => Math.floor((value - min) * stepsPerUnit);
  // Step s: from firstIn[s] up to firstIn[s + 1].
  const firstIn = new Int32Array(count + 3).fill(count);
  for (let rank = count - 1; rank >= 0; rank--) firstIn[stepOf(sorted[rank]!)] = rank;
  for (let s = count + 1; s >= 0; s--) firstIn[s] = Math.min(firstIn[s]!, firstIn[s + 1]!);
  return (value) => {
    const step = stepOf(value);
    return lowerBound(sorted, value, firstIn[step]!, firstIn[step + 1]!);
  };
}

function lowerBound(sorted: Float64Array, value: number, from: number, to: number): number {
  let low = from;
  let high = to;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid]! < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function widthValues(belief: Belief, param: number): Float64Array {
  const values = new Float64Array(belief.n);
  for (let i = 0; i < belief.n; i++) {
    const theta = belief.theta[i * PARAM_COUNT + param]!;
    values[i] = param === BARS_INDEX ? theta : Math.log(Math.abs(theta) || Number.MIN_VALUE);
  }
  return values;
}

export function paramWidths(belief: Belief): Float64Array {
  const widths = new Float64Array(LAMBDA_B_INDEX);
  for (let param = 0; param < LAMBDA_B_INDEX; param++) {
    const band = fastQuantiles(widthValues(belief, param), belief.weights, BAND_QUANTILES);
    widths[param] = band[1]! - band[0]!;
  }
  return widths;
}

export function informationShare(belief: Belief, priorWidths: Float64Array | undefined): number {
  if (!priorWidths || priorWidths.length === 0) return 0;
  const posteriorWidths = paramWidths(belief);
  let sum = 0;
  let count = 0;
  for (let param = 0; param < priorWidths.length; param++) {
    if (!(priorWidths[param]! > 0)) continue;
    sum += Math.min(1, posteriorWidths[param]! / priorWidths[param]!);
    count++;
  }
  return count > 0 ? Math.max(0, 1 - sum / count) : 0;
}

function summarizeParam(belief: Belief, param: ParamKey, index: number): ParamSummary {
  const quantiles = weightedQuantiles(belief, index, SUMMARY_QUANTILES);
  const p10 = quantiles[0]!;
  const median = quantiles[1]!;
  const p90 = quantiles[2]!;
  const isYenParam = index < LAMBDA_B_INDEX || (index >= HOME_OFFSET && index < SAVING_INDEX);
  const shareOfBudget = isYenParam
    ? { median: median / belief.scale, p10: p10 / belief.scale, p90: p90 / belief.scale }
    : null;
  return { param, median, p10, p90, shareOfBudget };
}

export function summarizeBelief(belief: Belief, essFloor = DEFAULTS.essFloor): BeliefSummary {
  const params = PARAM_KEYS.map((param, index) => summarizeParam(belief, param, index));
  const ess = preMoveEss(belief);
  return { params, ess, lowConfidence: ess < essFloor, scale: belief.scale };
}

function weightedSumWithin(
  belief: Belief,
  mask: Uint8Array,
): { sums: Float64Array; weight: number } {
  const sums = new Float64Array(PARAM_COUNT);
  let weight = 0;
  for (let i = 0; i < belief.n; i++) {
    if (!mask[i]) continue;
    const sampleWeight = belief.weights[i]!;
    weight += sampleWeight;
    for (let param = 0; param < PARAM_COUNT; param++) {
      sums[param] = sums[param]! + sampleWeight * belief.theta[i * PARAM_COUNT + param]!;
    }
  }
  return { sums, weight };
}

export function distinguishingParam(belief: Belief, mask: Uint8Array): DistinguishingParam | null {
  const { mean, sd } = weightedMoments(belief);
  const { sums: within, weight } = weightedSumWithin(belief, mask);
  if (!(weight > 0)) return null;
  let best = 0;
  let bestDistance = -1;
  for (let param = 0; param < AFFLUENCE_INDEX; param++) {
    within[param] = within[param]! / weight;
    const distance = sd[param]! > 0 ? Math.abs(within[param]! - mean[param]!) / sd[param]! : 0;
    if (distance > bestDistance) {
      bestDistance = distance;
      best = param;
    }
  }
  const direction = within[best]! >= mean[best]! ? "higher" : "lower";
  const ratio = mean[best]! !== 0 ? within[best]! / mean[best]! : 0;
  return { param: PARAM_KEYS[best]!, direction, weight, ratio };
}

export function weightedMoments(belief: Belief): {
  mean: Float64Array;
  sd: Float64Array;
  gammaCt: number;
} {
  const mean = new Float64Array(PARAM_COUNT);
  const squares = new Float64Array(PARAM_COUNT);
  let gammaCt = 0;
  let total = 0;
  for (let i = 0; i < belief.n; i++) {
    const weight = belief.weights[i]!;
    total += weight;
    const row = i * PARAM_COUNT;
    for (let param = 0; param < PARAM_COUNT; param++) {
      const value = belief.theta[row + param]!;
      mean[param] = mean[param]! + weight * value;
      squares[param] = squares[param]! + weight * value * value;
    }
    gammaCt += weight * belief.theta[row + GAMMA_INDEX]! * belief.theta[row + C_T_INDEX]!;
  }
  const sd = new Float64Array(PARAM_COUNT);
  if (total > 0) {
    for (let param = 0; param < PARAM_COUNT; param++) {
      mean[param] = mean[param]! / total;
      sd[param] = Math.sqrt(Math.max(0, squares[param]! / total - mean[param]! * mean[param]!));
    }
    gammaCt /= total;
  }
  return { mean, sd, gammaCt };
}
