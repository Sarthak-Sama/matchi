import { monthlyHours } from "./area-terms.js";
import { weightScale } from "./home-priors.js";
import { C_T_DIVISOR } from "./prior.js";
import {
  ARCHETYPES,
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  LAMBDA_B_INDEX,
  MAGNITUDE_TIER_SHARE,
  PARAM_COUNT,
  type AreaContext,
  type Belief,
  type Evidence,
  type EvidenceType,
  type FeatureKey,
  type Profile,
  type UtilityMatrix,
  type WeightKey,
} from "./types.js";

const MAGNITUDE_LOG_SD = 0.6;
const NO_PREFERENCE_SHARE = 0.005;
const HOUSEHOLD_KIDS_OTHER = 0.25;
const FAMILY = ARCHETYPES.indexOf("family");
const TRADEOFF_WIDTH_SHARE = 0.25;

type Item<T extends EvidenceType> = Extract<Evidence, { type: T }>;

export interface KernelScope {
  belief: Belief;
  util: UtilityMatrix;
  ctx: AreaContext;
  profile: Profile;
  beta: number;
  tau: number;
  out: Float64Array;
}

const sigmoid = (z: number): number =>
  z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));

const featureParam = (key: FeatureKey): number => FEATURE_OFFSET + FEATURE_KEYS.indexOf(key);

const hasUtility = (util: UtilityMatrix, area: number): boolean =>
  util.nSamples > 0 && Number.isFinite(util.u[area]!);

export function tradeoffTrips(evidence: Item<"time_tradeoff">, profile: Profile): number | null {
  const trips = evidence.tripsPerWeek ?? profile.anchors[0]?.tripsPerWeek;
  return trips !== undefined && trips > 0 ? trips : null;
}

function logChoice(
  u: Float32Array,
  row: number,
  pick: number,
  members: readonly number[],
  beta: number,
): number {
  let max = -Infinity;
  for (const member of members) {
    const value = u[row + member]!;
    if (value > max) max = value;
  }
  let sum = 0;
  for (const member of members) sum += Math.exp((u[row + member]! - max) / beta);
  return (u[row + pick]! - max) / beta - Math.log(sum);
}

function scorableIndices(ids: readonly string[], ctx: AreaContext, util: UtilityMatrix): number[] {
  const indices: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    const area = ctx.index.get(id);
    if (area === undefined || seen.has(area)) continue;
    if (util.nSamples > 0 && !Number.isFinite(util.u[area]!)) continue;
    seen.add(area);
    indices.push(area);
  }
  return indices;
}

function allScorableAreas(util: UtilityMatrix): number[] {
  const areas: number[] = [];
  for (let area = 0; area < util.nAreas; area++) {
    if (hasUtility(util, area)) areas.push(area);
  }
  return areas;
}

const overBudget = (rent: number, budget: number | undefined): number =>
  budget !== undefined ? Math.max(0, rent - budget) : 0;

export function preferArea(evidence: Item<"prefer_area">, scope: KernelScope): void {
  const { util, ctx, belief, beta, out } = scope;
  const scorable = scorableIndices([evidence.a, evidence.b], ctx, util);
  const a = ctx.index.get(evidence.a);
  const b = ctx.index.get(evidence.b);
  if (scorable.length < 2 || a === undefined || b === undefined) return;
  const { u } = util;
  for (let i = 0; i < belief.n; i++) {
    out[i] = sigmoid((u[i * util.nAreas + a]! - u[i * util.nAreas + b]!) / beta);
  }
}

function fillChoiceProbability(
  pickId: string,
  set: readonly string[],
  scope: KernelScope,
): boolean {
  const { util, ctx, belief, beta, out } = scope;
  const members = scorableIndices(set, ctx, util);
  const pick = ctx.index.get(pickId);
  if (pick === undefined || !members.includes(pick) || members.length < 2) return false;
  const { u } = util;
  for (let i = 0; i < belief.n; i++) {
    out[i] = Math.exp(logChoice(u, i * util.nAreas, pick, members, beta));
  }
  return true;
}

export function pickFromSet(evidence: Item<"pick_from_set">, scope: KernelScope): void {
  fillChoiceProbability(evidence.chosen, evidence.set, scope);
}

export function rejectArea(evidence: Item<"reject_area">, scope: KernelScope): void {
  if (!fillChoiceProbability(evidence.rejected, evidence.set, scope)) return;
  for (let i = 0; i < scope.belief.n; i++) scope.out[i] = 1 - scope.out[i]!;
}

export function direction(evidence: Item<"direction">, scope: KernelScope): void {
  const { belief, tau, out } = scope;
  const { param, yenPerUnit, size } = weightScale(evidence.feature);
  const unit = yenPerUnit(belief.scale);
  for (let i = 0; i < belief.n; i++) {
    const weight = belief.theta[i * PARAM_COUNT + param]! * unit;
    out[i] = sigmoid((evidence.sign * weight) / (tau * size));
  }
}

// A share is read against how large that weight usually is, so "a lot" means a lot for every key.
function logSpaceKernel(key: WeightKey, share: number, scope: KernelScope): void {
  const { belief, out } = scope;
  const scale = belief.scale;
  const { param, yenPerUnit, size } = weightScale(key);
  const unit = yenPerUnit(scale);
  const target = Math.log(scale * (share * size));
  const floor = 1e-9 * scale;
  const denominator = 2 * MAGNITUDE_LOG_SD * MAGNITUDE_LOG_SD;
  for (let i = 0; i < belief.n; i++) {
    const distance =
      Math.log(Math.max(Math.abs(belief.theta[i * PARAM_COUNT + param]! * unit), floor)) - target;
    out[i] = Math.exp(-(distance * distance) / denominator);
  }
}

export function magnitude(evidence: Item<"magnitude">, scope: KernelScope): void {
  logSpaceKernel(evidence.feature, MAGNITUDE_TIER_SHARE[evidence.tier], scope);
}

export function noPreference(evidence: Item<"no_preference">, scope: KernelScope): void {
  logSpaceKernel(evidence.feature, NO_PREFERENCE_SHARE, scope);
}

export function amenityTradeoff(evidence: Item<"amenity_tradeoff">, scope: KernelScope): void {
  const { belief, out } = scope;
  const { param, yenPerUnit, plenty } = weightScale(evidence.feature);
  const unit = yenPerUnit(belief.scale);
  const sign = evidence.accept ? 1 : -1;
  for (let i = 0; i < belief.n; i++) {
    const worth = plenty * belief.theta[i * PARAM_COUNT + param]! * unit - evidence.yen;
    out[i] = sigmoid((sign * worth) / (TRADEOFF_WIDTH_SHARE * evidence.yen));
  }
}

export function household(evidence: Item<"household">, scope: KernelScope): void {
  const { belief, tau, out } = scope;
  const medianCT = belief.scale / C_T_DIVISOR;
  const green = featureParam("green_space");
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    let likelihood = 1;
    if (evidence.kids !== undefined) {
      const isFamily = belief.archetype[i] === FAMILY;
      likelihood *= isFamily === evidence.kids ? 1 : HOUSEHOLD_KIDS_OTHER;
    }
    if (evidence.car === true) {
      likelihood *= sigmoid((medianCT - belief.theta[row + C_T_INDEX]!) / medianCT);
    }
    if (evidence.pets === true) likelihood *= sigmoid(belief.theta[row + green]! / tau);
    out[i] = likelihood;
  }
}

export function rankAreas(evidence: Item<"rank_areas">, scope: KernelScope): void {
  const { belief, util, ctx, beta, out } = scope;
  const order = scorableIndices(evidence.ranked, ctx, util);
  if (order.length < 2) return;
  const { u } = util;
  for (let i = 0; i < belief.n; i++) {
    let logP = 0;
    for (let place = 0; place < order.length - 1; place++) {
      logP += logChoice(u, i * util.nAreas, order[place]!, order.slice(place), beta);
    }
    out[i] = Math.exp(logP);
  }
}

export function compareImportance(evidence: Item<"compare_importance">, scope: KernelScope): void {
  const { belief, tau, out } = scope;
  const more = weightScale(evidence.more);
  const less = weightScale(evidence.less);
  // Each against its own usual size: some weights are large only because homes differ little in them.
  const moreUnit = more.yenPerUnit(belief.scale) / more.size;
  const lessUnit = less.yenPerUnit(belief.scale) / less.size;
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    const gap =
      Math.abs(belief.theta[row + more.param]! * moreUnit) -
      Math.abs(belief.theta[row + less.param]! * lessUnit);
    out[i] = sigmoid(gap / tau);
  }
}

export function timeTradeoff(evidence: Item<"time_tradeoff">, scope: KernelScope): void {
  const { belief, profile, out } = scope;
  const trips = tradeoffTrips(evidence, profile);
  const hours = trips === null ? 0 : monthlyHours(evidence.minutes, trips);
  if (!(hours > 0) || !(evidence.yen > 0)) return;
  const breakEvenCT = evidence.yen / hours;
  const sign = evidence.accept ? 1 : -1;
  for (let i = 0; i < belief.n; i++) {
    const excess = belief.theta[i * PARAM_COUNT + C_T_INDEX]! - breakEvenCT;
    out[i] = sigmoid((sign * excess) / (TRADEOFF_WIDTH_SHARE * breakEvenCT));
  }
}

export function areaReaction(
  evidence: Item<"like_area" | "dislike_area" | "viewed_area">,
  scope: KernelScope,
): void {
  const { belief, util, ctx, profile, out } = scope;
  const area = ctx.index.get(evidence.area);
  if (area === undefined || !hasUtility(util, area)) return;
  const budget = profile.budget?.value;
  const areaCount = util.nAreas;
  const liked = evidence.type !== "dislike_area";
  const members = Int32Array.from(allScorableAreas(util));
  const memberRent = new Float64Array(members.length);
  const memberOverBudget = new Float64Array(members.length);
  for (let k = 0; k < members.length; k++) {
    const rent = ctx.rent[members[k]!]!;
    memberRent[k] = rent;
    memberOverBudget[k] = overBudget(rent, budget);
  }
  const ownPosition = members.indexOf(area);
  const { u } = util;
  for (let i = 0; i < util.nSamples; i++) {
    const row = i * areaCount;
    const lambda = belief.theta[i * PARAM_COUNT + LAMBDA_B_INDEX]!;
    const ownValue =
      u[row + area]! + ctx.rent[area]! + lambda * overBudget(ctx.rent[area]!, budget);
    let below = 0;
    let ties = 0;
    for (let k = 0; k < members.length; k++) {
      if (k === ownPosition) continue;
      const value = u[row + members[k]!]! + memberRent[k]! + lambda * memberOverBudget[k]!;
      if (value < ownValue) below++;
      else if (value === ownValue) ties++;
    }
    const percentile = (below + ties / 2 + 0.5) / members.length;
    out[i] = liked ? percentile * percentile : (1 - percentile) * (1 - percentile);
  }
}
