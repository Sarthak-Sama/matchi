import {
  C_T_DIVISOR,
  C_T_INDEX,
  FEATURE_OFFSET,
  LAMBDA_B_INDEX,
  clamp01,
  isScorable,
  itemLogLikelihoods,
  weightsFromLogLikelihood,
} from "./belief.js";
import { monthlyHours } from "./features.js";
import {
  ARCHETYPES,
  FEATURE_KEYS,
  MAGNITUDE_TIER_SHARE,
  PARAM_COUNT,
  SOURCE_EPSILON,
  type AreaContext,
  type Belief,
  type BoundLikelihood,
  type EngineError,
  type Evidence,
  type FeatureKey,
  type Likelihood,
  type LoggedEvidence,
  type Predictive,
  type Profile,
  type SurpriseThreshold,
  type UtilityMatrix,
} from "./types.js";

/** Used only when ModelParams carries none; the values in use come from model_params via AreaContext. */
export const BETA_SHARE = 0.04;
export const TAU_SHARE = 0.01;
export const MAGNITUDE_LOG_SD = 0.6;
export const SURPRISE_TWO_OUTCOME = 0.15;
export const SURPRISE_AREA_REACTION = 0.1;
export const SURPRISE_MAGNITUDE = 0.1;
export const NO_PREFERENCE_SHARE = 0.005;
export const HOUSEHOLD_KIDS_OTHER = 0.25;
const FAMILY = ARCHETYPES.indexOf("family");

const sigmoid = (z: number): number =>
  z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));

const featureParam = (key: FeatureKey): number => FEATURE_OFFSET + FEATURE_KEYS.indexOf(key);

export function tradeoffTrips(
  e: Extract<Evidence, { type: "time_tradeoff" }>,
  profile: Profile,
): number | null {
  const n = e.tripsPerWeek ?? profile.anchors[0]?.tripsPerWeek;
  return n !== undefined && n > 0 ? n : null;
}

export function evidenceAreas(e: Evidence): string[] {
  switch (e.type) {
    case "prefer_area":
      return [e.a, e.b];
    case "pick_from_set":
      return [e.chosen, ...e.set];
    case "reject_area":
      return [e.rejected, ...e.set];
    case "like_area":
    case "dislike_area":
    case "viewed_area":
      return [e.area];
    case "rank_areas":
      return e.ranked;
    default:
      return [];
  }
}

export function validateEvidence(
  e: Evidence,
  ctx: AreaContext,
  profile: Profile,
  util?: UtilityMatrix,
): EngineError | null {
  for (const id of evidenceAreas(e)) {
    const a = ctx.index.get(id);
    if (a === undefined) return { code: "unknown_area", message: `No area with id ${id}` };
    if (util && !isScorable(util, a)) {
      return {
        code: "invalid_evidence",
        message: `Area ${id} has missing data or is unreachable, so it cannot be scored`,
      };
    }
  }
  if (e.type === "pick_from_set" && !e.set.includes(e.chosen)) {
    return { code: "invalid_evidence", message: "chosen must be one of set" };
  }
  if (e.type === "reject_area" && !e.set.includes(e.rejected)) {
    return { code: "invalid_evidence", message: "rejected must be one of set" };
  }
  if (e.type === "prefer_area" && e.a === e.b)
    return { code: "invalid_evidence", message: "a and b must differ" };
  if (e.type === "compare_importance" && e.more === e.less) {
    return { code: "invalid_evidence", message: "more and less must differ" };
  }
  if (e.type === "time_tradeoff") {
    if (!(e.yen > 0) || !(e.minutes > 0))
      return { code: "invalid_evidence", message: "yen and minutes must be positive" };
    if (tradeoffTrips(e, profile) === null) {
      return {
        code: "profile_incomplete",
        message: "time_tradeoff needs tripsPerWeek or a main anchor",
      };
    }
  }
  if (e.type === "rank_areas" && new Set(e.ranked).size !== e.ranked.length) {
    return { code: "invalid_evidence", message: "ranked areas must differ" };
  }
  if (
    e.type === "household" &&
    e.kids === undefined &&
    e.pets === undefined &&
    e.car === undefined
  ) {
    return { code: "invalid_evidence", message: "household needs at least one of kids, pets, car" };
  }
  if (e.type === "viewed_area" && e.source !== "implicit") {
    return {
      code: "invalid_evidence",
      message: "viewed_area is implicit evidence: its source must be 'implicit'",
    };
  }
  return null;
}

function logChoice(
  u: Float32Array,
  row: number,
  pick: number,
  members: readonly number[],
  beta: number,
): number {
  let max = -Infinity;
  for (const m of members) {
    const v = u[row + m]!;
    if (v > max) max = v;
  }
  let sum = 0;
  for (const m of members) sum += Math.exp((u[row + m]! - max) / beta);
  return (u[row + pick]! - max) / beta - Math.log(sum);
}

function scorableIndices(ids: readonly string[], ctx: AreaContext, util: UtilityMatrix): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    const a = ctx.index.get(id);
    if (a === undefined || seen.has(a)) continue;
    if (!isScorable(util, a)) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}

function likeArea(
  x: number,
  like: boolean,
  belief: { theta: Float64Array },
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  out: Float64Array,
): void {
  const nA = util.nAreas;
  const B = profile.budget?.value;
  const list: number[] = [];
  for (let a = 0; a < nA; a++) if (isScorable(util, a)) list.push(a);
  const m = list.length;
  const members = Int32Array.from(list);
  const add = new Float64Array(m);
  const over = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const rent = ctx.rent[members[k]!]!;
    add[k] = rent;
    over[k] = B !== undefined ? Math.max(0, rent - B) : 0;
  }
  const xk = list.indexOf(x);
  for (let i = 0; i < util.nSamples; i++) {
    const row = i * nA;
    const lambda = belief.theta[i * PARAM_COUNT + LAMBDA_B_INDEX]!;
    const vx =
      util.u[row + x]! +
      ctx.rent[x]! +
      lambda * (B !== undefined ? Math.max(0, ctx.rent[x]! - B) : 0);
    let below = 0;
    let ties = 0;
    for (let k = 0; k < m; k++) {
      if (k === xk) continue;
      const v = util.u[row + members[k]!]! + add[k]! + lambda * over[k]!;
      if (v < vx) below++;
      else if (v === vx) ties++;
    }
    const q = (below + ties / 2 + 0.5) / m;
    out[i] = like ? q * q : (1 - q) * (1 - q);
  }
}

function magnitudeKernel(belief: Belief, param: number, share: number, out: Float64Array): void {
  const B = belief.scale;
  const target = Math.log(B * share);
  const floor = 1e-9 * B;
  const denom = 2 * MAGNITUDE_LOG_SD * MAGNITUDE_LOG_SD;
  for (let i = 0; i < belief.n; i++) {
    const d = Math.log(Math.max(Math.abs(belief.theta[i * PARAM_COUNT + param]!), floor)) - target;
    out[i] = Math.exp(-(d * d) / denom);
  }
}

function householdLikelihood(
  e: Extract<Evidence, { type: "household" }>,
  belief: Belief,
  tau: number,
  out: Float64Array,
): void {
  const cMedian = belief.scale / C_T_DIVISOR;
  const green = featureParam("green_space");
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    let l = 1;
    if (e.kids !== undefined) {
      const family = belief.archetype[i] === FAMILY;
      l *= family === e.kids ? 1 : HOUSEHOLD_KIDS_OTHER;
    }
    if (e.car === true) l *= sigmoid((cMedian - belief.theta[row + C_T_INDEX]!) / cMedian);
    if (e.pets === true) l *= sigmoid(belief.theta[row + green]! / tau);
    out[i] = l;
  }
}

export const likelihood: Likelihood = (e, belief, util, ctx, profile, out) => {
  const n = belief.n;
  const B = belief.scale;
  const beta = (ctx.betaShare ?? BETA_SHARE) * B;
  const tau = (ctx.tauShare ?? TAU_SHARE) * B;
  const nA = util.nAreas;
  const th = belief.theta;
  switch (e.type) {
    case "prefer_area": {
      const idx = scorableIndices([e.a, e.b], ctx, util);
      const a = ctx.index.get(e.a);
      const b = ctx.index.get(e.b);
      if (idx.length < 2 || a === undefined || b === undefined) return void out.fill(1);
      for (let i = 0; i < n; i++)
        out[i] = sigmoid((util.u[i * nA + a]! - util.u[i * nA + b]!) / beta);
      return;
    }
    case "pick_from_set":
    case "reject_area": {
      const pickId = e.type === "pick_from_set" ? e.chosen : e.rejected;
      const members = scorableIndices(e.set, ctx, util);
      const pick = ctx.index.get(pickId);
      if (pick === undefined || !members.includes(pick) || members.length < 2)
        return void out.fill(1);
      for (let i = 0; i < n; i++) {
        const p = Math.exp(logChoice(util.u, i * nA, pick, members, beta));
        out[i] = e.type === "pick_from_set" ? p : 1 - p;
      }
      return;
    }
    case "direction": {
      const p = featureParam(e.feature);
      for (let i = 0; i < n; i++) out[i] = sigmoid((e.sign * th[i * PARAM_COUNT + p]!) / tau);
      return;
    }
    case "magnitude":
      return magnitudeKernel(belief, featureParam(e.feature), MAGNITUDE_TIER_SHARE[e.tier], out);
    case "no_preference":
      return magnitudeKernel(belief, featureParam(e.feature), NO_PREFERENCE_SHARE, out);
    case "amenity_tradeoff": {
      const p = featureParam(e.feature);
      const sign = e.accept ? 1 : -1;
      for (let i = 0; i < n; i++)
        out[i] = sigmoid((sign * (0.5 * th[i * PARAM_COUNT + p]! - e.yen)) / (0.25 * e.yen));
      return;
    }
    case "household":
      return householdLikelihood(e, belief, tau, out);
    case "rank_areas": {
      const order = scorableIndices(e.ranked, ctx, util);
      if (order.length < 2) return void out.fill(1);
      for (let i = 0; i < n; i++) {
        let logP = 0;
        for (let k = 0; k < order.length - 1; k++)
          logP += logChoice(util.u, i * nA, order[k]!, order.slice(k), beta);
        out[i] = Math.exp(logP);
      }
      return;
    }
    case "compare_importance": {
      const pm = featureParam(e.more);
      const pl = featureParam(e.less);
      for (let i = 0; i < n; i++) {
        const row = i * PARAM_COUNT;
        out[i] = sigmoid((Math.abs(th[row + pm]!) - Math.abs(th[row + pl]!)) / tau);
      }
      return;
    }
    case "time_tradeoff": {
      const trips = tradeoffTrips(e, profile);
      const hours = trips === null ? 0 : monthlyHours(e.minutes, trips);
      if (!(hours > 0) || !(e.yen > 0)) return void out.fill(1);
      const cStar = e.yen / hours;
      const sign = e.accept ? 1 : -1;
      for (let i = 0; i < n; i++)
        out[i] = sigmoid((sign * (th[i * PARAM_COUNT + C_T_INDEX]! - cStar)) / (0.25 * cStar));
      return;
    }
    case "like_area":
    case "dislike_area":
    case "viewed_area": {
      const x = ctx.index.get(e.area);
      if (x === undefined || !isScorable(util, x)) return void out.fill(1);
      likeArea(x, e.type !== "dislike_area", belief, util, ctx, profile, out);
      return;
    }
  }
};

export function bindLikelihood(
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): BoundLikelihood {
  return (e, belief, out) => likelihood(e, belief, util, ctx, profile, out);
}

export const predictive: Predictive = (weights, likelihoods, epsilon = SOURCE_EPSILON.text) => {
  let p = 0;
  for (let i = 0; i < weights.length; i++) {
    p += weights[i]! * ((1 - epsilon) * clamp01(likelihoods[i]!) + epsilon);
  }
  return p;
};

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

/** Half of chance: 0.15 for two-outcome items, 0.5 / n for a pick among n, half of (n - 1) / n for a reject; a full ranking has chance 1/n!. like_area, dislike_area and magnitude are not outcome probabilities. */
export const surpriseThreshold: SurpriseThreshold = (e) => {
  switch (e.type) {
    case "pick_from_set":
      return 0.5 / new Set(e.set).size;
    case "reject_area": {
      const n = new Set(e.set).size;
      return (0.5 * (n - 1)) / n;
    }
    case "rank_areas":
      return 0.5 / factorial(new Set(e.ranked).size);
    case "like_area":
    case "dislike_area":
      return SURPRISE_AREA_REACTION;
    case "magnitude":
      return SURPRISE_MAGNITUDE;
    case "no_preference":
    case "viewed_area":
      return 0;
    default:
      return SURPRISE_TWO_OUTCOME;
  }
};

/** A conflict must raise the item's predictive by at least this share of it to be named (noise in the replay is not a conflict). */
const MIN_CONFLICT_GAIN = 0.1;

export function findConflict(
  prior: Belief,
  others: readonly LoggedEvidence[],
  priorLikelihood: BoundLikelihood,
  L: Float64Array,
  p: number,
): string | undefined {
  const rows = itemLogLikelihoods(prior, others, priorLikelihood);
  const total = new Float64Array(prior.n);
  for (const row of rows) for (let i = 0; i < prior.n; i++) total[i] = total[i]! + row[i]!;
  const gainWithout = (drop: readonly number[]): number => {
    const logLik = total.slice();
    for (const d of drop) for (let i = 0; i < prior.n; i++) logLik[i] = logLik[i]! - rows[d]![i]!;
    return predictive(weightsFromLogLikelihood(prior, logLik), L, 0) - p;
  };
  const single = rows.map((_, o) => gainWithout([o]));
  let best = -1;
  let bestGain = MIN_CONFLICT_GAIN * p;
  for (let o = 0; o < single.length; o++) {
    if (single[o]! > bestGain) {
      best = o;
      bestGain = single[o]!;
    }
  }
  for (let x = 0; x < rows.length; x++) {
    for (let y = x + 1; y < rows.length; y++) {
      const gain = gainWithout([x, y]);
      if (gain > bestGain) {
        best = single[x]! >= single[y]! ? x : y;
        bestGain = gain;
      }
    }
  }
  return best >= 0 ? others[best]!.id : undefined;
}

/** Not when either item is weak: weakening is how a resolution is recorded, so a resolved pair is never asked again, even after a restore. */
export function pendingWorthy(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  conflictsWith: string,
): boolean {
  const other = others.find((x) => x.id === conflictsWith);
  return item.strength !== "weak" && other !== undefined && other.strength !== "weak";
}
