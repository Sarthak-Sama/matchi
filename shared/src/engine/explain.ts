import { distinguishingParam } from "./belief-summary.js";
import { breakdownAt, subtractBreakdown } from "./breakdown.js";
import { dataGap } from "./features.js";
import {
  FIRM_LIMIT_Z,
  anchorCaps,
  firmBudgetMet,
  firmCapMet,
  travelNoiseSd,
} from "./firm-limits.js";
import {
  bestAreaPerSample,
  feasibleAreas,
  maskOf,
  pABeatsB,
  topFeasible,
  winProbability,
} from "./utility.js";
import {
  FEATURE_KEYS,
  type AreaContext,
  type Belief,
  type Breakdown,
  type BreakdownTerm,
  type Comparison,
  type Profile,
  type UtilityMatrix,
  type WhyNot,
} from "./types.js";

const WINS_FOR_SOME_MIN_WEIGHT = 0.01;
const DOMINATED_MAX_PWIN = 0.05;
const PLAUSIBLE_WEIGHT_FACTOR = 2;

function budgetGap(rent: number, budget: number, sigma: number): number {
  if (rent > budget) return rent - budget;
  return rent - budget * Math.exp((sigma * sigma) / 2 - FIRM_LIMIT_Z * sigma);
}

type FirmLimitFailure = Extract<WhyNot, { kind: "fails_firm_limit" }>;

function failure(
  localityId: string,
  limit: FirmLimitFailure["limit"],
  by: number,
  unit: FirmLimitFailure["unit"],
): FirmLimitFailure {
  return { kind: "fails_firm_limit", localityId, limit, by, unit };
}

function dataGapFailure(area: number, localityId: string, ctx: AreaContext): WhyNot | null {
  const gap = dataGap(ctx.areas[area]!);
  if (gap === "uninhabited") return failure(localityId, "uninhabited", 0, "none");
  if (gap === "nullRent" || !Number.isFinite(ctx.rent[area]!)) {
    return failure(localityId, "null_rent", 0, "none");
  }
  if (gap === "missingAccess") return failure(localityId, "no_access", 0, "none");
  if (ctx.minutes.some((row) => !Number.isFinite(row[area]!))) {
    return failure(localityId, "disconnected", 0, "none");
  }
  return null;
}

function commuteCapFailure(
  area: number,
  localityId: string,
  ctx: AreaContext,
  profile: Profile,
): WhyNot | null {
  const caps = anchorCaps(profile);
  for (let m = 0; m < caps.length; m++) {
    const cap = caps[m];
    const minutes = ctx.minutes[m]?.[area];
    if (!cap?.firm || minutes === undefined) continue;
    const sd = travelNoiseSd(ctx, area, minutes);
    if (firmCapMet(minutes, cap.value, sd)) continue;
    const by = minutes > cap.value ? minutes - cap.value : minutes + FIRM_LIMIT_Z * sd - cap.value;
    return {
      ...failure(localityId, "commute_cap", by, "minutes"),
      anchorId: profile.anchors[m]!.id,
    };
  }
  return null;
}

function firmLimitFailure(
  area: number,
  localityId: string,
  ctx: AreaContext,
  profile: Profile,
): WhyNot | null {
  const dataFailure = dataGapFailure(area, localityId, ctx);
  if (dataFailure) return dataFailure;
  const budget = profile.budget;
  const rent = ctx.rent[area]!;
  const sigma = ctx.sigmaRent[area]!;
  if (budget?.firm && !firmBudgetMet(rent, budget.value, sigma)) {
    return failure(localityId, "budget", budgetGap(rent, budget.value, sigma), "yen");
  }
  return commuteCapFailure(area, localityId, ctx, profile);
}

function smallestWeightChange(
  gap: number,
  area: Breakdown,
  top: Breakdown,
): { term: BreakdownTerm; factor: number } | null {
  const candidates: { term: BreakdownTerm; shortfall: number }[] = [
    { term: "timeCost", shortfall: area.timeCost - top.timeCost },
    ...FEATURE_KEYS.map((key) => ({
      term: key,
      shortfall: area.features[key] - top.features[key],
    })),
  ];
  let best: { term: BreakdownTerm; factor: number } | null = null;
  for (const { term, shortfall } of candidates) {
    if (!(shortfall > 0)) continue;
    const factor = 1 + gap / shortfall;
    if (!best || factor < best.factor) best = { term, factor };
  }
  return best;
}

function needsWeightChange(
  localityId: string,
  term: BreakdownTerm,
  factor: number,
  gapYen: number,
  pWin: number,
): WhyNot {
  return { kind: "needs_weight_change", localityId, term, factor, gapYen, pWin };
}

function weightChangeReason(
  area: number,
  top: number,
  localityId: string,
  pWin: number,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): WhyNot {
  const areaBreakdown = breakdownAt(area, belief, ctx, profile);
  const topBreakdown = breakdownAt(top, belief, ctx, profile);
  const gap = topBreakdown.total - areaBreakdown.total;
  const rent = ctx.rent[area]!;
  if (gap > 0) {
    const change = smallestWeightChange(gap, areaBreakdown, topBreakdown);
    const plausible = change !== null && change.factor <= PLAUSIBLE_WEIGHT_FACTOR;
    if (!plausible && gap < rent) {
      return needsWeightChange(localityId, "rent", 1 - gap / rent, gap, pWin);
    }
    if (change) return needsWeightChange(localityId, change.term, change.factor, gap, pWin);
  }
  if (rent < ctx.rent[top]! && pWin >= DOMINATED_MAX_PWIN) {
    const gapYen = Math.max(0, gap);
    return needsWeightChange(localityId, "rent", 1 - gapYen / rent, gapYen, pWin);
  }
  return { kind: "dominated", localityId, gapYen: gap, pWin };
}

export function explainWhyNot(
  localityId: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): WhyNot {
  const area = ctx.index.get(localityId);
  if (area === undefined) return { kind: "unknown_area", localityId };

  if (!ctx.feasible[area]) {
    const limitFailure = firmLimitFailure(area, localityId, ctx, profile);
    if (limitFailure) return limitFailure;
  }

  const top = topFeasible(util, belief.weights, ctx.feasible, 1)[0] ?? -1;
  if (top === area) return { kind: "is_top_pick", localityId };

  const bestPerSample = bestAreaPerSample(util, feasibleAreas(ctx.feasible));
  const distinguishing = distinguishingParam(belief, maskOf(bestPerSample, area));
  if (distinguishing && distinguishing.weight >= WINS_FOR_SOME_MIN_WEIGHT) {
    const { weight, param, ratio } = distinguishing;
    return { kind: "wins_for_some", localityId, weight, param, ratio };
  }

  if (top < 0) return { kind: "dominated", localityId, gapYen: 0, pWin: 0 };
  const pWin = pBeats(util, belief, area, top);
  return weightChangeReason(area, top, localityId, pWin, belief, ctx, profile);
}

function pBeats(util: UtilityMatrix, belief: Belief, x: number, y: number): number {
  const { areaIdx, u } = util.noisy;
  const columnX = areaIdx.indexOf(x);
  const columnY = areaIdx.indexOf(y);
  if (columnX >= 0 && columnY >= 0) {
    return winProbability(belief.weights, util.nSamples, u, areaIdx.length, columnX, columnY);
  }
  return pABeatsB(util, belief.weights, x, y);
}

export function explainCompare(
  a: string,
  b: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): Comparison {
  const indexA = ctx.index.get(a);
  const indexB = ctx.index.get(b);
  if (indexA === undefined || indexB === undefined) {
    const unknownId = indexA === undefined ? a : b;
    throw Object.assign(new Error(`No area with id ${unknownId}`), { code: "unknown_area" });
  }
  const diff = subtractBreakdown(
    breakdownAt(indexA, belief, ctx, profile),
    breakdownAt(indexB, belief, ctx, profile),
  );
  return { a, b, diff, pABeatsB: pBeats(util, belief, indexA, indexB) };
}
