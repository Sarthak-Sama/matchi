// whyNot and compare (docs/plans/engine-spec.md, "Explanations"). Computed
// from the same samples and utilities as the recommendation.
import { distinguishingParam } from "./belief.js";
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

/** whyNot step 2: samples where x is best must carry at least this weight. */
const WINS_FOR_SOME_MIN_WEIGHT = 0.01;
/** A cheaper area is called dominated only when it beats the top pick with less than this posterior probability. */
const DOMINATED_MAX_PWIN = 0.05;
/** A weight change up to this factor is a plausible reading of the person; beyond it the rent gap is reported instead. */
const PLAUSIBLE_WEIGHT_FACTOR = 2;

/**
 * Point gap rent - B; when the point estimate fits but P(rent <= B) is below
 * FIRM_LIMIT_CONFIDENCE, rent minus the highest rent that would reach it.
 */
function budgetGap(rent: number, budget: number, sigma: number): number {
  if (rent > budget) return rent - budget;
  return rent - budget * Math.exp((sigma * sigma) / 2 - FIRM_LIMIT_Z * sigma);
}

/** Why an infeasible area is out: the first data gap or firm limit it fails. */
function firmLimitFailure(
  x: number,
  localityId: string,
  ctx: AreaContext,
  profile: Profile,
): WhyNot | null {
  const fails = (limit: "uninhabited" | "null_rent" | "no_access" | "disconnected"): WhyNot => ({
    kind: "fails_firm_limit",
    localityId,
    limit,
    by: 0,
    unit: "none",
  });
  const gap = dataGap(ctx.areas[x]!);
  if (gap === "uninhabited") return fails("uninhabited");
  if (gap === "nullRent" || !Number.isFinite(ctx.rent[x]!)) return fails("null_rent");
  if (gap === "missingAccess") return fails("no_access");
  if (ctx.minutes.some((row) => !Number.isFinite(row[x]!))) return fails("disconnected");

  const budget = profile.budget;
  const rent = ctx.rent[x]!;
  const sigma = ctx.sigmaRent[x]!;
  if (budget?.firm && !firmBudgetMet(rent, budget.value, sigma)) {
    return {
      kind: "fails_firm_limit",
      localityId,
      limit: "budget",
      by: budgetGap(rent, budget.value, sigma),
      unit: "yen",
    };
  }
  const caps = anchorCaps(profile);
  for (let m = 0; m < caps.length; m++) {
    const cap = caps[m];
    const t = ctx.minutes[m]?.[x];
    if (!cap?.firm || t === undefined) continue;
    const sd = travelNoiseSd(ctx, x, t);
    if (!firmCapMet(t, cap.value, sd)) {
      const anchorId = profile.anchors[m]!.id;
      const by = t > cap.value ? t - cap.value : t + FIRM_LIMIT_Z * sd - cap.value;
      return {
        kind: "fails_firm_limit",
        localityId,
        limit: "commute_cap",
        by,
        unit: "minutes",
        anchorId,
      };
    }
  }
  return null;
}

/** The term (other than rent and the penalties, which have no weight to grow) that needs the smallest factor to close `gap`. */
function smallestWeightChange(
  gap: number,
  bx: Breakdown,
  bt: Breakdown,
): { term: BreakdownTerm; factor: number } | null {
  const candidates: { term: BreakdownTerm; shortfall: number }[] = [
    { term: "timeCost", shortfall: bx.timeCost - bt.timeCost },
    ...FEATURE_KEYS.map((k) => ({ term: k, shortfall: bx.features[k] - bt.features[k] })),
  ];
  let best: { term: BreakdownTerm; factor: number } | null = null;
  for (const { term, shortfall } of candidates) {
    if (!(shortfall > 0)) continue;
    const factor = 1 + gap / shortfall;
    if (!best || factor < best.factor) best = { term, factor };
  }
  return best;
}

/** whyNot step 3, at the mean parameters: what would have to change for x to be the top pick. */
function weightChangeReason(
  x: number,
  top: number,
  localityId: string,
  pWin: number,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): WhyNot {
  const bx = breakdownAt(x, belief, ctx, profile);
  const bt = breakdownAt(top, belief, ctx, profile);
  const G = bt.total - bx.total;
  const rentX = ctx.rent[x]!;
  if (G > 0) {
    const found = smallestWeightChange(G, bx, bt);
    // Past a plausible shift in what the person values, a rent G lower is the plainer reason.
    const plausible = found !== null && found.factor <= PLAUSIBLE_WEIGHT_FACTOR;
    if (!plausible && G < rentX)
      return {
        kind: "needs_weight_change",
        localityId,
        term: "rent",
        factor: 1 - G / rentX,
        gapYen: G,
        pWin,
      };
    if (found)
      return {
        kind: "needs_weight_change",
        localityId,
        term: found.term,
        factor: found.factor,
        gapYen: G,
        pWin,
      };
  }
  if (rentX < ctx.rent[top]! && pWin >= DOMINATED_MAX_PWIN) {
    const gap = Math.max(0, G);
    return {
      kind: "needs_weight_change",
      localityId,
      term: "rent",
      factor: 1 - gap / rentX,
      gapYen: gap,
      pWin,
    };
  }
  return { kind: "dominated", localityId, gapYen: G, pWin };
}

/**
 * Four steps. Infeasible areas first say which firm limit or data gap rules
 * them out. The top pick is the feasible area with the highest expected U.
 * Step 2 asks whether some plausible reading of the person makes x the best.
 * Step 3 skips the rent and penalty terms (no weight to grow); when the gap
 * G <= 0 or no term favours x, it returns `dominated` with gapYen = G.
 */
export function explainWhyNot(
  localityId: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): WhyNot {
  const x = ctx.index.get(localityId);
  if (x === undefined) return { kind: "unknown_area", localityId };

  if (!ctx.feasible[x]) {
    const failure = firmLimitFailure(x, localityId, ctx, profile);
    if (failure) return failure;
  }

  const top = topFeasible(util, belief.weights, ctx.feasible, 1)[0] ?? -1;
  if (top === x) return { kind: "is_top_pick", localityId };

  const bestPerSample = bestAreaPerSample(util, feasibleAreas(ctx.feasible));
  const d = distinguishingParam(belief, maskOf(bestPerSample, x));
  if (d && d.weight >= WINS_FOR_SOME_MIN_WEIGHT) {
    return { kind: "wins_for_some", localityId, weight: d.weight, param: d.param, ratio: d.ratio };
  }

  if (top < 0) return { kind: "dominated", localityId, gapYen: 0, pWin: 0 };
  return weightChangeReason(x, top, localityId, pBeats(util, belief, x, top), belief, ctx, profile);
}

/** P(x beats y) under the belief: from util.noisy when it covers both, else from the noise-free util.u. */
function pBeats(util: UtilityMatrix, belief: Belief, x: number, y: number): number {
  const { areaIdx, u } = util.noisy;
  const cx = areaIdx.indexOf(x);
  const cy = areaIdx.indexOf(y);
  if (cx >= 0 && cy >= 0)
    return winProbability(belief.weights, util.nSamples, u, areaIdx.length, cx, cy);
  return pABeatsB(util, belief.weights, x, y);
}

/**
 * Term-by-term difference at the mean parameters plus P(a beats b) from
 * util.noisy when both areas are covered (the engine passes a util whose
 * noisy block covers exactly [a, b]); otherwise from noise-free util.u.
 * Unknown ids throw an Error with code 'unknown_area'.
 */
export function explainCompare(
  a: string,
  b: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): Comparison {
  const ia = ctx.index.get(a);
  const ib = ctx.index.get(b);
  if (ia === undefined || ib === undefined) {
    throw Object.assign(new Error(`No area with id ${ia === undefined ? a : b}`), {
      code: "unknown_area",
    });
  }
  const diff = subtractBreakdown(
    breakdownAt(ia, belief, ctx, profile),
    breakdownAt(ib, belief, ctx, profile),
  );
  return { a, b, diff, pABeatsB: pBeats(util, belief, ia, ib) };
}
