// What it takes to bring areas back when a firm limit rules them out: per
// limit that is set, the minimum relaxation that makes enough areas feasible,
// then fixed steps beyond it (docs/plans/engine-spec.md, "Explanations").
import { areaTerms } from "./area-terms.js";
import { weightedMoments } from "./belief.js";
import { utilityAtMean } from "./breakdown.js";
import { DEFAULTS } from "./defaults.js";
import { buildAreaContext } from "./features.js";
import {
  FIRM_LIMIT_Z,
  anchorCaps,
  firmFailure,
  travelNoiseSd,
  withAnchorCap,
} from "./firm-limits.js";
import type {
  AnchorTimes,
  AreaContext,
  AreaFeatures,
  Belief,
  ModelParams,
  Profile,
  RelaxOption,
} from "./types.js";

const RELAX_BUDGET_STEPS = [0.05, 0.1, 0.2] as const;
const RELAX_CAP_STEPS = [5, 10, 15] as const;
/** How far the minimum-relaxation search looks: the budget up to this multiple, a cap up to this many more minutes. */
const RELAX_BUDGET_MAX_FACTOR = 3;
const RELAX_CAP_MAX_MINUTES = 60;

interface Evaluation {
  /** Feasible areas. */
  count: number;
  /** Best expected U over the feasible areas. */
  best: number;
  /** Best expected U over every scorable area, firm limits ignored. */
  bestScorable: number;
}

/**
 * One option per step of every limit that is set (unset limits are skipped;
 * one commute_cap group per capped anchor), the minimum relaxation first.
 * Every option is tested against one context of the current profile: rent and
 * minutes do not depend on the limits, only feasibility and the penalty terms
 * do. The belief is kept as is. `k` is the number of feasible areas the
 * minimum relaxation must reach; `held` is the context of the current profile
 * when the caller already has it.
 */
export function explainRelax(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  profile: Profile,
  anchorTimes: AnchorTimes,
  belief: Belief,
  k = DEFAULTS.shortlistSize,
  held?: AreaContext,
): RelaxOption[] {
  const ctx = held ?? buildAreaContext(areas, params, profile, anchorTimes);
  const relaxation = new Relaxation(ctx, profile, belief, k);
  const options = [...relaxation.budgetOptions(), ...relaxation.capOptions()];
  markBinding(options);
  return options;
}

class Relaxation {
  private readonly scorable: Uint8Array;
  private readonly mean: Float64Array;
  private readonly capCoef: number;
  private readonly base: Evaluation;
  private readonly reference: number;

  constructor(
    private readonly ctx: AreaContext,
    private readonly profile: Profile,
    belief: Belief,
    private readonly k: number,
  ) {
    this.scorable = areaTerms(ctx, profile).scorable;
    const { mean, gammaCt } = weightedMoments(belief);
    this.mean = mean;
    this.capCoef = gammaCt;
    this.base = this.evaluate(profile);
    this.reference = this.base.count > 0 ? this.base.best : this.base.bestScorable;
  }

  budgetOptions(): RelaxOption[] {
    const budget = this.profile.budget;
    if (!budget) return [];
    const withBudget = (value: number): Profile => ({
      ...this.profile,
      budget: { ...budget, value },
    });
    const min = this.needsMinimum()
      ? minimumBudget(this.ctx, this.profile, this.scorable, this.k)
      : null;
    const options: RelaxOption[] = [];
    if (min !== null)
      options.push(this.option("budget", min / budget.value - 1, min, withBudget(min)));
    for (const step of RELAX_BUDGET_STEPS) {
      const value = budget.value * (1 + step);
      if (min === null || value > min)
        options.push(this.option("budget", step, value, withBudget(value)));
    }
    return options;
  }

  capOptions(): RelaxOption[] {
    const options: RelaxOption[] = [];
    anchorCaps(this.profile).forEach((cap, m) => {
      if (!cap) return;
      const anchorId = this.profile.anchors[m]!.id;
      const withCap = (value: number): Profile => withAnchorCap(this.profile, m, { ...cap, value });
      const min = this.needsMinimum()
        ? minimumCap(this.ctx, this.profile, this.scorable, m, this.k)
        : null;
      if (min !== null)
        options.push(this.option("commute_cap", min - cap.value, min, withCap(min), anchorId));
      for (const step of RELAX_CAP_STEPS) {
        const value = cap.value + step;
        if (min === null || value > min)
          options.push(this.option("commute_cap", step, value, withCap(value), anchorId));
      }
    });
    return options;
  }

  private needsMinimum(): boolean {
    return this.base.count < this.k;
  }

  private evaluate(profile: Profile): Evaluation {
    const eu = utilityAtMean(this.mean, this.capCoef, this.ctx, profile);
    let count = 0;
    let best = -Infinity;
    let bestScorable = -Infinity;
    for (let a = 0; a < this.ctx.areas.length; a++) {
      if (!this.scorable[a]) continue;
      if (eu[a]! > bestScorable) bestScorable = eu[a]!;
      if (firmFailure(this.ctx, profile, a) !== null) continue;
      count++;
      if (eu[a]! > best) best = eu[a]!;
    }
    return { count, best, bestScorable };
  }

  /**
   * areasGained is the change in feasible count; yenGained the rise of the
   * best expected U over the feasible set, against the best scorable area when
   * nothing is feasible now; bestAfterYen that best after the step.
   */
  private option(
    limit: RelaxOption["limit"],
    step: number,
    newValue: number,
    relaxed: Profile,
    anchorId?: string,
  ): RelaxOption {
    const after = this.evaluate(relaxed);
    const bestAfterYen = Number.isFinite(after.best) ? after.best : null;
    const yenGained =
      Number.isFinite(this.reference) && bestAfterYen !== null
        ? Math.max(0, bestAfterYen - this.reference)
        : 0;
    const option: RelaxOption = {
      limit,
      step,
      newValue,
      areasGained: after.count - this.base.count,
      yenGained,
      bestAfterYen,
      binding: false,
    };
    return anchorId !== undefined ? { ...option, anchorId } : option;
  }
}

function limitGroup(o: RelaxOption): string {
  return `${o.limit}:${o.anchorId ?? ""}`;
}

/**
 * Marks every step of the limit (and anchor) whose first step gains the most
 * yen, ties broken by more areas gained, then by the earlier limit.
 */
function markBinding(options: RelaxOption[]): void {
  const firstOfGroup = new Map<string, RelaxOption>();
  for (const o of options) if (!firstOfGroup.has(limitGroup(o))) firstOfGroup.set(limitGroup(o), o);
  let binding: RelaxOption | null = null;
  for (const o of firstOfGroup.values()) {
    if (
      !binding ||
      o.yenGained > binding.yenGained ||
      (o.yenGained === binding.yenGained && o.areasGained > binding.areasGained)
    )
      binding = o;
  }
  for (const o of options) o.binding = binding !== null && limitGroup(o) === limitGroup(binding);
}

/** The value of each scorable area that passes every limit of `others`, as `needed` gives it. */
function neededValues(
  ctx: AreaContext,
  others: Profile,
  scorable: Uint8Array,
  needed: (a: number) => number,
): number[] {
  const values: number[] = [];
  for (let a = 0; a < ctx.areas.length; a++) {
    if (!scorable[a] || firmFailure(ctx, others, a) !== null) continue;
    values.push(needed(a));
  }
  return values;
}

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
  const v = kthSmallest(
    neededValues(ctx, others, scorable, (a) => {
      const s = ctx.sigmaRent[a]!;
      return ctx.rent[a]! * Math.exp(FIRM_LIMIT_Z * s - (s * s) / 2);
    }),
    k,
  );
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
  const v = kthSmallest(
    neededValues(ctx, others, scorable, (a) => {
      const t = ctx.minutes[m]![a]!;
      return t + FIRM_LIMIT_Z * travelNoiseSd(ctx, a, t);
    }),
    k,
  );
  if (v === null || v <= cap.value) return null;
  const rounded = Math.ceil(v + 0.01);
  return rounded <= cap.value + RELAX_CAP_MAX_MINUTES ? rounded : null;
}

function kthSmallest(values: number[], k: number): number | null {
  if (k < 1 || values.length < k) return null;
  values.sort((x, y) => x - y);
  return values[k - 1]!;
}
