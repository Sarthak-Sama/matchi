import { areaTerms } from "./area-terms.js";
import { weightedMoments } from "./belief-summary.js";
import { addFeatureTerms, baseUtility } from "./utility.js";
import {
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  type AreaContext,
  type Belief,
  type Breakdown,
  type FeatureKey,
  type Profile,
} from "./types.js";

const FEATURE_COUNT = FEATURE_KEYS.length;

function emptyFeatures(): Record<FeatureKey, number> {
  return Object.fromEntries(FEATURE_KEYS.map((key) => [key, 0])) as Record<FeatureKey, number>;
}

export function zeroBreakdown(): Breakdown {
  return {
    rent: 0,
    timeCost: 0,
    features: emptyFeatures(),
    budgetPenalty: 0,
    capPenalty: 0,
    total: 0,
  };
}

export function breakdownAt(
  areaIdx: number,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): Breakdown {
  const { mean } = weightedMoments(belief);
  const terms = areaTerms(ctx, profile);
  const timeValue = mean[C_T_INDEX]!;
  const features = emptyFeatures();
  let featureSum = 0;
  FEATURE_KEYS.forEach((key, j) => {
    const term = mean[FEATURE_OFFSET + j]! * ctx.sat[areaIdx * FEATURE_COUNT + j]!;
    features[key] = term;
    featureSum += term;
  });
  const rent = -ctx.rent[areaIdx]!;
  const timeCost = -timeValue * terms.hours[areaIdx]!;
  const budgetPenalty = -mean[LAMBDA_B_INDEX]! * terms.overBudget[areaIdx]!;
  const capPenalty = -mean[GAMMA_INDEX]! * timeValue * terms.overCap[areaIdx]!;
  return {
    rent,
    timeCost,
    features,
    budgetPenalty,
    capPenalty,
    total: rent + timeCost + featureSum + budgetPenalty + capPenalty,
  };
}

export function subtractBreakdown(a: Breakdown, b: Breakdown): Breakdown {
  const features = emptyFeatures();
  for (const key of FEATURE_KEYS) features[key] = a.features[key] - b.features[key];
  return {
    rent: a.rent - b.rent,
    timeCost: a.timeCost - b.timeCost,
    features,
    budgetPenalty: a.budgetPenalty - b.budgetPenalty,
    capPenalty: a.capPenalty - b.capPenalty,
    total: a.total - b.total,
  };
}

export function utilityAtMean(
  mean: Float64Array,
  capCoef: number,
  ctx: AreaContext,
  profile: Profile,
): Float64Array {
  const terms = areaTerms(ctx, profile);
  const timeValue = mean[C_T_INDEX]!;
  const utilities = new Float64Array(ctx.areas.length);
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!terms.scorable[a]) {
      utilities[a] = -Infinity;
      continue;
    }
    const base = baseUtility(
      ctx.rent[a]!,
      timeValue,
      terms.hours[a]!,
      mean[LAMBDA_B_INDEX]!,
      terms.overBudget[a]!,
      capCoef,
      terms.overCap[a]!,
    );
    utilities[a] = addFeatureTerms(base, mean, FEATURE_OFFSET, ctx.sat, a * FEATURE_COUNT);
  }
  return utilities;
}

export function medianFeasibleArea(belief: Belief, ctx: AreaContext, profile: Profile): number {
  const { mean } = weightedMoments(belief);
  const expected = utilityAtMean(mean, mean[GAMMA_INDEX]! * mean[C_T_INDEX]!, ctx, profile);
  const feasible: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++) {
    if (ctx.feasible[a] && Number.isFinite(expected[a]!)) feasible.push(a);
  }
  if (feasible.length === 0) return -1;
  feasible.sort((x, y) => expected[x]! - expected[y]! || x - y);
  return feasible[Math.floor((feasible.length - 1) / 2)]!;
}
