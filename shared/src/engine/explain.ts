// Breakdowns, whyNot, compare and relax, computed from the same samples and
// utilities as the recommendation. Does not import recommend.ts (recommend
// imports this file).
import {
  C_T_INDEX,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  bestPerSample,
  distinguishingParam,
  flaggedAreas,
  maskOf,
  topFeasible,
  weightedMoments,
} from "./belief.js";
import {
  FIRM_LIMIT_Z,
  anchorCaps,
  areaTerms,
  dataGap,
  firmFailure,
  firmMiss,
  travelNoiseSd,
} from "./features.js";
import {
  FEATURE_KEYS,
  type AreaContext,
  type Belief,
  type Breakdown,
  type BreakdownAt,
  type BreakdownTerm,
  type ExplainCompare,
  type ExplainRelax,
  type ExplainWhyNot,
  type FeatureKey,
  type Limit,
  type Profile,
  type RelaxOption,
  type UtilityMatrix,
  type WhyNot,
} from "./types.js";

/** whyNot says an area wins for some people only when the samples where it is best carry at least this weight. */
export const WINS_FOR_SOME_MIN_WEIGHT = 0.01;
export const RELAX_BUDGET_STEPS = [0.05, 0.1, 0.2] as const;
export const RELAX_CAP_STEPS = [5, 10, 15] as const;
/** How far the minimum-relaxation search looks: the budget up to this multiple, a cap up to this many more minutes. */
export const RELAX_BUDGET_MAX_FACTOR = 3;
export const RELAX_CAP_MAX_MINUTES = 60;
/** A cheaper area is called dominated only when it beats the top pick with less than this posterior probability. */
export const DOMINATED_MAX_PWIN = 0.05;
/** whyNot step 3: a weight change up to this factor is a plausible reading of the person; beyond it the rent gap is reported instead. */
export const PLAUSIBLE_WEIGHT_FACTOR = 2;

const NF = FEATURE_KEYS.length;

function emptyFeatures(): Record<FeatureKey, number> {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0])) as Record<FeatureKey, number>;
}

/** Each term of U at the weighted mean parameters (means, not medians). Sums to total. */
export const breakdownAt: BreakdownAt = (areaIdx, belief, ctx, profile) => {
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
};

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

/** Feasible area whose breakdown total at the mean parameters is the median (lower middle); -1 if none. */
export function medianFeasibleArea(belief: Belief, ctx: AreaContext, profile: Profile): number {
  const { mean, gammaCt } = weightedMoments(belief);
  const eu = meanUtility(mean, gammaCt, ctx, profile, false);
  const idx: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++)
    if (ctx.feasible[a] && Number.isFinite(eu[a]!)) idx.push(a);
  if (idx.length === 0) return -1;
  idx.sort((x, y) => eu[x]! - eu[y]! || x - y);
  return idx[Math.floor((idx.length - 1) / 2)]!;
}

/**
 * U at given parameter moments per area. exact = true uses E[gamma c_T] for
 * the cap term, so it equals the weighted expected U (U is linear in c_T, w,
 * lambda and gamma c_T); false uses mean gamma times mean c_T (breakdown).
 */
function meanUtility(
  mean: Float64Array,
  gammaCt: number,
  ctx: AreaContext,
  profile: Profile,
  exact: boolean,
): Float64Array {
  const terms = areaTerms(ctx, profile);
  const c = mean[C_T_INDEX]!;
  const capCoef = exact ? gammaCt : mean[GAMMA_INDEX]! * c;
  const out = new Float64Array(ctx.areas.length);
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!terms.scorable[a]) {
      out[a] = -Infinity;
      continue;
    }
    let v =
      -ctx.rent[a]! -
      c * terms.hours[a]! -
      mean[LAMBDA_B_INDEX]! * terms.overBudget[a]! -
      capCoef * terms.overCap[a]!;
    for (let j = 0; j < NF; j++) v += mean[FEATURE_OFFSET + j]! * ctx.sat[a * NF + j]!;
    out[a] = v;
  }
  return out;
}

/** Feasible area with the highest expected noise-free U; -1 if none. */
export function topPick(util: UtilityMatrix, belief: Belief, ctx: AreaContext): number {
  return topFeasible(util, belief.weights, ctx.feasible, 1)[0] ?? -1;
}

/**
 * Point gap rent - B; when the point estimate fits but P(rent <= B) is below
 * FIRM_LIMIT_CONFIDENCE, rent minus the highest rent that would reach it.
 */
function budgetGap(rent: number, budget: number, sigma: number): number {
  if (rent > budget) return rent - budget;
  return rent - budget * Math.exp((sigma * sigma) / 2 - FIRM_LIMIT_Z * sigma);
}

/** Minutes over the cap; when the estimate fits but is too uncertain, the extra margin needed. */
function minutesGap(minutes: number, cap: number, sd: number): number {
  if (minutes > cap) return minutes - cap;
  return minutes + FIRM_LIMIT_Z * sd - cap;
}

function failsLimit(
  localityId: string,
  limit: "uninhabited" | "null_rent" | "no_access" | "disconnected",
): WhyNot {
  return { kind: "fails_firm_limit", localityId, limit, by: 0, unit: "none" };
}

/** Why an infeasible area fails: missing data, or a firm limit it misses. Null when no reason is found. */
function whyInfeasible(
  localityId: string,
  x: number,
  ctx: AreaContext,
  profile: Profile,
): WhyNot | null {
  const gap = dataGap(ctx.areas[x]!);
  if (gap === "uninhabited") return failsLimit(localityId, "uninhabited");
  if (gap === "nullRent" || !Number.isFinite(ctx.rent[x]!))
    return failsLimit(localityId, "null_rent");
  if (gap === "missingAccess") return failsLimit(localityId, "no_access");
  if (ctx.minutes.some((row) => !Number.isFinite(row[x]!)))
    return failsLimit(localityId, "disconnected");

  const miss = firmMiss(ctx, profile, x);
  if (miss === null) return null;
  if (miss.limit === "budget") {
    const by = budgetGap(miss.rent, miss.budget, miss.sigma);
    return { kind: "fails_firm_limit", localityId, limit: "budget", by, unit: "yen" };
  }
  return {
    kind: "fails_firm_limit",
    localityId,
    limit: "commute_cap",
    by: minutesGap(miss.minutes, miss.cap, miss.sd),
    unit: "minutes",
    anchorId: profile.anchors[miss.anchorIndex]!.id,
  };
}

/** Whether area x is the best feasible area for enough of the belief to say it wins for some people. */
function winsForSome(
  localityId: string,
  x: number,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
): WhyNot | null {
  const winners = bestPerSample(util, flaggedAreas(ctx.feasible));
  const d = distinguishingParam(belief, maskOf(winners, x));
  if (d && d.weight >= WINS_FOR_SOME_MIN_WEIGHT) {
    return { kind: "wins_for_some", localityId, weight: d.weight, param: d.param, ratio: d.ratio };
  }
  return null;
}

/**
 * The term whose weight would have to grow the least for x to match the top
 * pick, as a factor on that weight. Rent and the penalty terms are skipped:
 * there is no weight to grow.
 */
function cheapestWeightChange(
  x: Breakdown,
  top: Breakdown,
  gap: number,
): { term: BreakdownTerm; factor: number } | null {
  const advantages: { term: BreakdownTerm; yen: number }[] = [
    { term: "timeCost", yen: x.timeCost - top.timeCost },
    ...FEATURE_KEYS.map((key) => ({ term: key, yen: x.features[key] - top.features[key] })),
  ];
  let best: { term: BreakdownTerm; factor: number } | null = null;
  for (const { term, yen } of advantages) {
    if (!(yen > 0)) continue;
    const factor = 1 + gap / yen;
    if (best === null || factor < best.factor) best = { term, factor };
  }
  return best;
}

/** What would have to change for x to beat the top pick; `dominated` when no plausible change does it. */
function needsWeightChange(
  localityId: string,
  x: number,
  top: number,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): WhyNot {
  if (top < 0) return { kind: "dominated", localityId, gapYen: 0, pWin: 0 };
  const pWin = pBeats(util, belief, x, top);
  const bx = breakdownAt(x, belief, ctx, profile);
  const bt = breakdownAt(top, belief, ctx, profile);
  const gap = bt.total - bx.total;
  const rentX = ctx.rent[x]!;
  if (gap > 0) {
    const change = cheapestWeightChange(bx, bt, gap);
    // Past a plausible shift in what the person values, a rent `gap` lower is the plainer reason.
    const plausible = change !== null && change.factor <= PLAUSIBLE_WEIGHT_FACTOR;
    if (!plausible && gap < rentX) {
      return {
        kind: "needs_weight_change",
        localityId,
        term: "rent",
        factor: 1 - gap / rentX,
        gapYen: gap,
        pWin,
      };
    }
    if (change) {
      return {
        kind: "needs_weight_change",
        localityId,
        term: change.term,
        factor: change.factor,
        gapYen: gap,
        pWin,
      };
    }
  }
  if (rentX < ctx.rent[top]! && pWin >= DOMINATED_MAX_PWIN) {
    const gapYen = Math.max(0, gap);
    return {
      kind: "needs_weight_change",
      localityId,
      term: "rent",
      factor: 1 - gapYen / rentX,
      gapYen,
      pWin,
    };
  }
  return { kind: "dominated", localityId, gapYen: gap, pWin };
}

/**
 * Why an area is not the top pick: a firm limit or missing data rules it out,
 * it wins for part of the belief, or some weight would have to change.
 */
export const explainWhyNot: ExplainWhyNot = (localityId, belief, util, ctx, profile) => {
  const x = ctx.index.get(localityId);
  if (x === undefined) return { kind: "unknown_area", localityId };

  if (!ctx.feasible[x]) {
    const failure = whyInfeasible(localityId, x, ctx, profile);
    if (failure) return failure;
  }

  const top = topPick(util, belief, ctx);
  if (top === x) return { kind: "is_top_pick", localityId };

  return (
    winsForSome(localityId, x, belief, util, ctx) ??
    needsWeightChange(localityId, x, top, belief, util, ctx, profile)
  );
};

/** 1 when a beats b, 0.5 on a tie, else 0. */
export function winShare(a: number, b: number): number {
  if (a > b) return 1;
  if (a === b) return 0.5;
  return 0;
}

/** P(x beats y) under the belief: from util.noisy when it covers both, else from the noise-free util.u. */
function pBeats(util: UtilityMatrix, belief: Belief, x: number, y: number): number {
  const { areaIdx, u } = util.noisy;
  const cx = areaIdx.indexOf(x);
  const cy = areaIdx.indexOf(y);
  const noisy = cx >= 0 && cy >= 0;
  const nC = areaIdx.length;
  let p = 0;
  for (let i = 0; i < util.nSamples; i++) {
    const a = noisy ? u[i * nC + cx]! : util.u[i * util.nAreas + x]!;
    const b = noisy ? u[i * nC + cy]! : util.u[i * util.nAreas + y]!;
    p += belief.weights[i]! * winShare(a, b);
  }
  return p;
}

/**
 * Term-by-term difference at the mean parameters plus P(a beats b) from
 * util.noisy when both areas are covered (the engine passes a util whose
 * noisy block covers exactly [a, b]); otherwise from noise-free util.u.
 * Unknown ids throw an Error with code 'unknown_area'.
 */
export const explainCompare: ExplainCompare = (a, b, belief, util, ctx, profile) => {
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
};

/** The profile with anchor m's cap replaced; the main anchor's legacy profile.commuteCap is updated in place of a missing anchor cap. */
function withAnchorCap(profile: Profile, m: number, cap: Limit): Profile {
  if (m === 0 && profile.anchors[0]?.cap === undefined && profile.commuteCap !== undefined) {
    return { ...profile, commuteCap: cap };
  }
  return { ...profile, anchors: profile.anchors.map((a, i) => (i === m ? { ...a, cap } : a)) };
}

/**
 * Per limit that is set (one commute_cap group per capped anchor): first the
 * minimum relaxation that makes at least k areas feasible, then the fixed
 * steps beyond it. Every option is tested against one context of the current
 * profile: rent and minutes do not depend on the limits, only feasibility and
 * the penalty terms do.
 * areasGained = feasible count change; yenGained = rise of the best expected
 * U over the feasible set (exact, from the parameter moments), against the
 * best scorable area when nothing is feasible now; bestAfterYen = that best
 * after the step. The belief is kept as is. binding marks every step of the
 * limit (and anchor) with the largest yen gain at its first step (ties: more
 * areas gained, then the earlier limit).
 */
export const explainRelax: ExplainRelax = (ctx, profile, belief, k) => {
  const { scorable } = areaTerms(ctx, profile);
  const { mean, gammaCt } = weightedMoments(belief);
  const evaluate = (p: Profile): { count: number; best: number; bestScorable: number } => {
    const eu = meanUtility(mean, gammaCt, ctx, p, true);
    let count = 0;
    let best = -Infinity;
    let bestScorable = -Infinity;
    for (let a = 0; a < ctx.areas.length; a++) {
      if (!scorable[a]) continue;
      if (eu[a]! > bestScorable) bestScorable = eu[a]!;
      if (firmFailure(ctx, p, a) !== null) continue;
      count++;
      if (eu[a]! > best) best = eu[a]!;
    }
    return { count, best, bestScorable };
  };
  const base = evaluate(profile);
  const reference = base.count > 0 ? base.best : base.bestScorable;
  const options: RelaxOption[] = [];
  const add = (
    limit: RelaxOption["limit"],
    step: number,
    newValue: number,
    p: Profile,
    anchorId?: string,
  ): void => {
    const r = evaluate(p);
    const after = Number.isFinite(r.best) ? r.best : null;
    const yenGained =
      Number.isFinite(reference) && after !== null ? Math.max(0, after - reference) : 0;
    const option: RelaxOption = {
      limit,
      step,
      newValue,
      areasGained: r.count - base.count,
      yenGained,
      bestAfterYen: after,
      binding: false,
    };
    options.push(anchorId !== undefined ? { ...option, anchorId } : option);
  };
  const need = base.count < k;
  const budget = profile.budget;
  if (budget) {
    const B = budget.value;
    const min = need ? minimumBudget(ctx, profile, scorable, k) : null;
    const withBudget = (v: number): Profile => ({ ...profile, budget: { ...budget, value: v } });
    if (min !== null) add("budget", min / B - 1, min, withBudget(min));
    for (const s of RELAX_BUDGET_STEPS) {
      const v = B * (1 + s);
      if (min === null || v > min) add("budget", s, v, withBudget(v));
    }
  }
  anchorCaps(profile).forEach((cap, m) => {
    if (!cap) return;
    const anchorId = profile.anchors[m]!.id;
    const min = need ? minimumCap(ctx, profile, scorable, m, k) : null;
    const withCap = (v: number): Profile => withAnchorCap(profile, m, { ...cap, value: v });
    if (min !== null) add("commute_cap", min - cap.value, min, withCap(min), anchorId);
    for (const s of RELAX_CAP_STEPS) {
      const v = cap.value + s;
      if (min === null || v > min) add("commute_cap", s, v, withCap(v), anchorId);
    }
  });
  const group = (o: RelaxOption): string => `${o.limit}:${o.anchorId ?? ""}`;
  let binding: RelaxOption | null = null;
  for (const o of options) {
    const isFirstStep = options.find((x) => group(x) === group(o)) === o;
    if (!isFirstStep) continue;
    if (
      !binding ||
      o.yenGained > binding.yenGained ||
      (o.yenGained === binding.yenGained && o.areasGained > binding.areasGained)
    )
      binding = o;
  }
  for (const o of options) o.binding = binding !== null && group(o) === group(binding);
  return options;
};

/**
 * The smallest firm budget (rounded up to 100 yen) under which at least k
 * areas are feasible, other limits unchanged; null when the budget is soft,
 * already enough, or more than RELAX_BUDGET_MAX_FACTOR times away. Each area
 * passes from rent exp(z sigma - sigma^2 / 2), where P(rent <= B) reaches
 * FIRM_LIMIT_CONFIDENCE, so the k-th smallest of those is the answer (the
 * exact result a bisection on the budget would converge to).
 */
function minimumBudget(
  ctx: AreaContext,
  profile: Profile,
  scorable: Uint8Array,
  k: number,
): number | null {
  const budget = profile.budget;
  if (!budget?.firm) return null;
  const others: Profile = { ...profile, budget: { ...budget, firm: false } };
  const needed: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!scorable[a] || firmFailure(ctx, others, a) !== null) continue;
    const s = ctx.sigmaRent[a]!;
    needed.push(ctx.rent[a]! * Math.exp(FIRM_LIMIT_Z * s - (s * s) / 2));
  }
  const v = kthSmallest(needed, k);
  if (v === null || v <= budget.value) return null;
  const rounded = Math.ceil((v + 1) / 100) * 100; // the extra yen keeps the CDF approximation on the passing side
  return rounded <= budget.value * RELAX_BUDGET_MAX_FACTOR ? rounded : null;
}

/** The smallest firm cap of anchor m (whole minutes) giving at least k feasible areas; as minimumBudget, within RELAX_CAP_MAX_MINUTES. */
function minimumCap(
  ctx: AreaContext,
  profile: Profile,
  scorable: Uint8Array,
  m: number,
  k: number,
): number | null {
  const cap = anchorCaps(profile)[m];
  if (!cap?.firm) return null;
  const others = withAnchorCap(profile, m, { ...cap, firm: false });
  const needed: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!scorable[a] || firmFailure(ctx, others, a) !== null) continue;
    const t = ctx.minutes[m]![a]!;
    needed.push(t + FIRM_LIMIT_Z * travelNoiseSd(ctx, a, t));
  }
  const v = kthSmallest(needed, k);
  if (v === null || v <= cap.value) return null;
  const rounded = Math.ceil(v + 0.01);
  return rounded <= cap.value + RELAX_CAP_MAX_MINUTES ? rounded : null;
}

function kthSmallest(values: number[], k: number): number | null {
  if (k < 1 || values.length < k) return null;
  values.sort((x, y) => x - y);
  return values[k - 1]!;
}
