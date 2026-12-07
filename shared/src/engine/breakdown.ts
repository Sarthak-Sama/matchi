// Term-by-term utility of an area at the mean parameters, and the median feasible area.
import { areaTerms } from "./area-terms.js";
import { weightedMoments } from "./belief.js";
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

const NF = FEATURE_KEYS.length;

function emptyFeatures(): Record<FeatureKey, number> {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0])) as Record<FeatureKey, number>;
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

/** Each term of U at the weighted mean parameters (means, not medians). Sums to total. */
export function breakdownAt(
  areaIdx: number,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): Breakdown {
  const { mean } = weightedMoments(belief);
  const terms = areaTerms(ctx, profile);
  const c = mean[C_T_INDEX]!;
  const features = emptyFeatures();
  let featureSum = 0;
  FEATURE_KEYS.forEach((k, j) => {
    const v = mean[FEATURE_OFFSET + j]! * ctx.sat[areaIdx * NF + j]!;
    features[k] = v;
    featureSum += v;
  });
  const rent = -ctx.rent[areaIdx]!;
  const timeCost = -c * terms.hours[areaIdx]!;
  const budgetPenalty = -mean[LAMBDA_B_INDEX]! * terms.overBudget[areaIdx]!;
  const capPenalty = -mean[GAMMA_INDEX]! * c * terms.overCap[areaIdx]!;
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
  for (const k of FEATURE_KEYS) features[k] = a.features[k] - b.features[k];
  return {
    rent: a.rent - b.rent,
    timeCost: a.timeCost - b.timeCost,
    features,
    budgetPenalty: a.budgetPenalty - b.budgetPenalty,
    capPenalty: a.capPenalty - b.capPenalty,
    total: a.total - b.total,
  };
}

/**
 * U per area at the given parameter means. capCoef is the cap term's
 * coefficient: E[gamma c_T] makes this the weighted expected U (U is linear in
 * c_T, w, lambda and gamma c_T); mean gamma times mean c_T gives the breakdown's.
 */
export function utilityAtMean(
  mean: Float64Array,
  capCoef: number,
  ctx: AreaContext,
  profile: Profile,
): Float64Array {
  const terms = areaTerms(ctx, profile);
  const c = mean[C_T_INDEX]!;
  const out = new Float64Array(ctx.areas.length);
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!terms.scorable[a]) {
      out[a] = -Infinity;
      continue;
    }
    const v = baseUtility(
      ctx.rent[a]!,
      c,
      terms.hours[a]!,
      mean[LAMBDA_B_INDEX]!,
      terms.overBudget[a]!,
      capCoef,
      terms.overCap[a]!,
    );
    out[a] = addFeatureTerms(v, mean, FEATURE_OFFSET, ctx.sat, a * NF);
  }
  return out;
}

/** Feasible area whose breakdown total at the mean parameters is the median (lower middle); -1 if none. */
export function medianFeasibleArea(belief: Belief, ctx: AreaContext, profile: Profile): number {
  const { mean } = weightedMoments(belief);
  const eu = utilityAtMean(mean, mean[GAMMA_INDEX]! * mean[C_T_INDEX]!, ctx, profile);
  const idx: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++)
    if (ctx.feasible[a] && Number.isFinite(eu[a]!)) idx.push(a);
  if (idx.length === 0) return -1;
  idx.sort((x, y) => eu[x]! - eu[y]! || x - y);
  return idx[Math.floor((idx.length - 1) / 2)]!;
}
