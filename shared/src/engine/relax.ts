import { areaTerms } from "./area-terms.js";
import { weightedMoments } from "./belief-summary.js";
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
const RELAX_BUDGET_MAX_FACTOR = 3;
const RELAX_CAP_MAX_MINUTES = 60;

interface Evaluation {
  count: number;
  best: number;
  bestScorable: number;
}

const MINIMUM_BUDGET_ROUNDING_YEN = 100;
const PASSING_SIDE_MARGIN_YEN = 1;
const MINIMUM_CAP_EPSILON_MINUTES = 0.01;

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
    const minimum = this.needsMinimum()
      ? minimumBudget(this.ctx, this.profile, this.scorable, this.k)
      : null;
    const options: RelaxOption[] = [];
    if (minimum !== null) {
      const step = minimum / budget.value - 1;
      options.push(this.option("budget", step, minimum, withBudget(minimum)));
    }
    for (const step of RELAX_BUDGET_STEPS) {
      const value = budget.value * (1 + step);
      if (minimum === null || value > minimum) {
        options.push(this.option("budget", step, value, withBudget(value)));
      }
    }
    return options;
  }

  capOptions(): RelaxOption[] {
    const options: RelaxOption[] = [];
    anchorCaps(this.profile).forEach((cap, anchorIndex) => {
      if (!cap) return;
      const anchorId = this.profile.anchors[anchorIndex]!.id;
      const withCap = (value: number): Profile =>
        withAnchorCap(this.profile, anchorIndex, { ...cap, value });
      const minimum = this.needsMinimum()
        ? minimumCap(this.ctx, this.profile, this.scorable, anchorIndex, this.k)
        : null;
      if (minimum !== null) {
        const step = minimum - cap.value;
        options.push(this.option("commute_cap", step, minimum, withCap(minimum), anchorId));
      }
      for (const step of RELAX_CAP_STEPS) {
        const value = cap.value + step;
        if (minimum === null || value > minimum) {
          options.push(this.option("commute_cap", step, value, withCap(value), anchorId));
        }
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

  private option(
    limit: RelaxOption["limit"],
    step: number,
    newValue: number,
    relaxed: Profile,
    anchorId?: string,
  ): RelaxOption {
    const after = this.evaluate(relaxed);
    const bestAfterYen = Number.isFinite(after.best) ? after.best : null;
    const yenGained = this.yenGainedBy(bestAfterYen);
    const option: RelaxOption = {
      limit,
      step,
      newValue,
      areasGained: after.count - this.base.count,
      yenGained,
      bestAfterYen,
      binding: false,
    };
    if (anchorId !== undefined) option.anchorId = anchorId;
    return option;
  }

  private yenGainedBy(bestAfterYen: number | null): number {
    if (bestAfterYen === null || !Number.isFinite(this.reference)) return 0;
    return Math.max(0, bestAfterYen - this.reference);
  }
}

function limitGroup(option: RelaxOption): string {
  return `${option.limit}:${option.anchorId ?? ""}`;
}

function gainsMore(candidate: RelaxOption, incumbent: RelaxOption): boolean {
  if (candidate.yenGained !== incumbent.yenGained) return candidate.yenGained > incumbent.yenGained;
  return candidate.areasGained > incumbent.areasGained;
}

function markBinding(options: RelaxOption[]): void {
  const firstOfGroup = new Map<string, RelaxOption>();
  for (const option of options) {
    if (!firstOfGroup.has(limitGroup(option))) firstOfGroup.set(limitGroup(option), option);
  }
  let binding: RelaxOption | null = null;
  for (const option of firstOfGroup.values()) {
    if (!binding || gainsMore(option, binding)) binding = option;
  }
  for (const option of options) {
    option.binding = binding !== null && limitGroup(option) === limitGroup(binding);
  }
}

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

function minimumBudget(
  ctx: AreaContext,
  profile: Profile,
  scorable: Uint8Array,
  k: number,
): number | null {
  const budget = profile.budget;
  if (!budget?.firm) return null;
  const others: Profile = { ...profile, budget: { ...budget, firm: false } };
  const smallestPassingBudget = kthSmallest(
    neededValues(ctx, others, scorable, (a) => {
      const sigma = ctx.sigmaRent[a]!;
      return ctx.rent[a]! * Math.exp(FIRM_LIMIT_Z * sigma - (sigma * sigma) / 2);
    }),
    k,
  );
  if (smallestPassingBudget === null || smallestPassingBudget <= budget.value) return null;
  const rounded =
    Math.ceil((smallestPassingBudget + PASSING_SIDE_MARGIN_YEN) / MINIMUM_BUDGET_ROUNDING_YEN) *
    MINIMUM_BUDGET_ROUNDING_YEN;
  return rounded <= budget.value * RELAX_BUDGET_MAX_FACTOR ? rounded : null;
}

function minimumCap(
  ctx: AreaContext,
  profile: Profile,
  scorable: Uint8Array,
  anchorIndex: number,
  k: number,
): number | null {
  const cap = anchorCaps(profile)[anchorIndex];
  if (!cap?.firm) return null;
  const others = withAnchorCap(profile, anchorIndex, { ...cap, firm: false });
  const smallestPassingCap = kthSmallest(
    neededValues(ctx, others, scorable, (a) => {
      const minutes = ctx.minutes[anchorIndex]![a]!;
      return minutes + FIRM_LIMIT_Z * travelNoiseSd(ctx, a, minutes);
    }),
    k,
  );
  if (smallestPassingCap === null || smallestPassingCap <= cap.value) return null;
  const rounded = Math.ceil(smallestPassingCap + MINIMUM_CAP_EPSILON_MINUTES);
  return rounded <= cap.value + RELAX_CAP_MAX_MINUTES ? rounded : null;
}

function kthSmallest(values: number[], k: number): number | null {
  if (k < 1 || values.length < k) return null;
  values.sort((x, y) => x - y);
  return values[k - 1]!;
}
