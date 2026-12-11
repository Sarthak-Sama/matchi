// Evidence likelihoods, predictive probability and surprise
// (docs/plans/engine-spec.md, "Evidence"). Every likelihood reads the
// noise-free util.u. Pure and deterministic.
import { monthlyHours } from "./area-terms.js";
import { C_T_DIVISOR } from "./prior.js";
import {
  ARCHETYPES,
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  LAMBDA_B_INDEX,
  MAGNITUDE_TIER_SHARE,
  PARAM_COUNT,
  SOURCE_EPSILON,
  type AreaContext,
  type Belief,
  type BoundLikelihood,
  type EngineError,
  type Evidence,
  type FeatureKey,
  type LoggedEvidence,
  type Profile,
  type UtilityMatrix,
} from "./types.js";

/** Choice noise beta and statement noise tau, as shares of scale, used only when ModelParams carries none. */
const BETA_SHARE = 0.04;
const TAU_SHARE = 0.01;
/** Width of the magnitude kernel in log space. */
const MAGNITUDE_LOG_SD = 0.6;
const SURPRISE_TWO_OUTCOME = 0.15;
/**
 * like_area / dislike_area are surprising when E[q^2] (like) or E[(1 - q)^2]
 * (dislike) is below this. A uniform percentile q gives 1/3, so 0.1 means the
 * belief puts the area well into the bottom (like) or top (dislike) of its
 * ranking: a q of about 0.3 or less (0.7 or more for dislike).
 */
const SURPRISE_AREA_REACTION = 0.1;
/**
 * magnitude is surprising when the kernel's predictive is below this share of
 * its maximum (1): the stated tier sits more than about 2.1 kernel sds
 * (MAGNITUDE_LOG_SD in log space, so a factor of about 3.5) from where the
 * belief has the weight.
 */
const SURPRISE_MAGNITUDE = 0.1;
/** no_preference: |w| centred at this share of the budget, well below the 'low' tier. */
const NO_PREFERENCE_SHARE = 0.005;
/** household kids: likelihood of the archetypes the statement points away from. */
const HOUSEHOLD_KIDS_OTHER = 0.25;
const FAMILY = ARCHETYPES.indexOf("family");

const sigmoid = (z: number): number =>
  z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));

const featureParam = (key: FeatureKey): number => FEATURE_OFFSET + FEATURE_KEYS.indexOf(key);

/** A likelihood outside [0, 1], or NaN, is clamped; NaN reads as 0 so only the lapse floor applies. */
export function clampUnit(l: number): number {
  if (l > 1) return 1;
  if (l > 0) return l;
  return 0;
}

/** Trips per week a time_tradeoff item refers to: its own, else the main anchor's. */
function tradeoffTrips(
  e: Extract<Evidence, { type: "time_tradeoff" }>,
  profile: Profile,
): number | null {
  const n = e.tripsPerWeek ?? profile.anchors[0]?.tripsPerWeek;
  return n !== undefined && n > 0 ? n : null;
}

/** Area ids an item names. */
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

/**
 * Checks an item against the current context before it is applied. Unknown
 * area -> unknown_area. An area with no utility (null inputs, disconnected)
 * -> invalid_evidence. time_tradeoff with no trips -> profile_incomplete.
 * `util` is optional: without it only id membership is checked.
 */
export function validateEvidence(
  e: Evidence,
  ctx: AreaContext,
  profile: Profile,
  util?: UtilityMatrix,
): EngineError | null {
  for (const id of evidenceAreas(e)) {
    const a = ctx.index.get(id);
    if (a === undefined) return { code: "unknown_area", message: `No area with id ${id}` };
    if (util && util.nSamples > 0 && !Number.isFinite(util.u[a]!)) {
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

/** log of the softmax probability of `pick` among `members`, by log-sum-exp. */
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

/** Index of each id, dropping ids that have no utility. */
function scorableIndices(ids: readonly string[], ctx: AreaContext, util: UtilityMatrix): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    const a = ctx.index.get(id);
    if (a === undefined || seen.has(a)) continue;
    if (util.nSamples > 0 && !Number.isFinite(util.u[a]!)) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}

/**
 * q(x)^2 or (1 - q(x))^2 per sample. q is the percentile rank of
 * V(x) = U(x) + R(x) + lambda_B [R(x) - B]+ among all areas with a
 * utility, ignoring firm limits; q = (below + ties/2 + 0.5) / m.
 */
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
  for (let a = 0; a < nA; a++) if (util.nSamples > 0 && Number.isFinite(util.u[a]!)) list.push(a);
  const m = list.length;
  // Members packed, so the per-sample scan reads them in order; x itself is skipped by splitting the range.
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

/** exp(-(ln|w| - ln(share B))^2 / 2 sd^2) per sample: the log-space kernel behind magnitude and no_preference. */
function magnitudeKernel(belief: Belief, param: number, share: number, out: Float64Array): void {
  const B = belief.scale;
  const target = Math.log(B * share);
  const floor = 1e-9 * B; // stands in for ln|w| at w = 0
  const denom = 2 * MAGNITUDE_LOG_SD * MAGNITUDE_LOG_SD;
  for (let i = 0; i < belief.n; i++) {
    const d = Math.log(Math.max(Math.abs(belief.theta[i * PARAM_COUNT + param]!), floor)) - target;
    out[i] = Math.exp(-(d * d) / denom);
  }
}

/**
 * Product of the stated facts. kids: the family archetype keeps 1 and the
 * others get HOUSEHOLD_KIDS_OTHER (inverse for kids: false). car: a mild
 * sigmoid favouring c_T below its prior median scale / C_T_DIVISOR, width one
 * median. pets: green_space weight positive, as a direction item.
 */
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

/** Fills out[i] with L_e(theta_i) in [0, 1]. Uninformative items (an area that lost its utility after a profile change) give 1 everywhere. */
export function likelihood(
  e: Evidence,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  out: Float64Array,
): void {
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
      if (idx.length < 2 || a === undefined || b === undefined) {
        out.fill(1);
        return;
      }
      for (let i = 0; i < n; i++)
        out[i] = sigmoid((util.u[i * nA + a]! - util.u[i * nA + b]!) / beta);
      return;
    }
    case "pick_from_set":
    case "reject_area": {
      const pickId = e.type === "pick_from_set" ? e.chosen : e.rejected;
      const members = scorableIndices(e.set, ctx, util);
      const pick = ctx.index.get(pickId);
      if (pick === undefined || !members.includes(pick) || members.length < 2) {
        out.fill(1);
        return;
      }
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
      magnitudeKernel(belief, featureParam(e.feature), MAGNITUDE_TIER_SHARE[e.tier], out);
      return;
    case "no_preference":
      magnitudeKernel(belief, featureParam(e.feature), NO_PREFERENCE_SHARE, out);
      return;
    case "amenity_tradeoff": {
      // The time_tradeoff shape on w_j: accept iff half the saturation range, 0.5 w_j, is worth more than yen.
      const p = featureParam(e.feature);
      const sign = e.accept ? 1 : -1;
      for (let i = 0; i < n; i++)
        out[i] = sigmoid((sign * (0.5 * th[i * PARAM_COUNT + p]! - e.yen)) / (0.25 * e.yen));
      return;
    }
    case "household":
      householdLikelihood(e, belief, tau, out);
      return;
    case "rank_areas": {
      // Plackett-Luce: each place is a softmax choice among the places not yet filled; the last place is forced.
      const order = scorableIndices(e.ranked, ctx, util);
      if (order.length < 2) {
        out.fill(1);
        return;
      }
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
      if (!(hours > 0) || !(e.yen > 0)) {
        out.fill(1);
        return;
      }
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
      if (x === undefined || util.nSamples === 0 || !Number.isFinite(util.u[x]!)) {
        out.fill(1);
        return;
      }
      likeArea(x, e.type !== "dislike_area", belief, util, ctx, profile, out);
      return;
    }
  }
}

/** The likelihood bound to one util/ctx/profile, for replay. */
export function bindLikelihood(
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): BoundLikelihood {
  return (e, belief, out) => likelihood(e, belief, util, ctx, profile, out);
}

/**
 * A bound likelihood that remembers each item's row. L_e(theta_i) does not
 * depend on the weights, so an item is computed once, not once per replay.
 * Only for beliefs that share the samples it was bound to. `retain` drops the
 * rows of items that left the log.
 */
export function memoizeLikelihood(raw: BoundLikelihood): {
  likelihood: BoundLikelihood;
  retain(log: readonly LoggedEvidence[]): void;
} {
  const rows = new Map<string, Float64Array>();
  return {
    likelihood: (e, belief, out) => {
      const key = JSON.stringify(e);
      const row = rows.get(key);
      if (row) {
        out.set(row);
        return;
      }
      raw(e, belief, out);
      rows.set(key, Float64Array.from(out));
    },
    retain: (log) => {
      const live = new Set(log.map((e) => JSON.stringify(e)));
      for (const key of rows.keys()) if (!live.has(key)) rows.delete(key);
    },
  };
}

/** p_e = sum_i pi_i ((1 - eps) L_i + eps). Strength alpha is not applied. Pass the item's epsilon (itemEpsilon). */
export function predictive(
  weights: Float64Array,
  likelihoods: Float64Array,
  epsilon = SOURCE_EPSILON.text,
): number {
  let p = 0;
  for (let i = 0; i < weights.length; i++) {
    p += weights[i]! * ((1 - epsilon) * clampUnit(likelihoods[i]!) + epsilon);
  }
  return p;
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

/**
 * The likelihood below which an item counts as surprising: 0.15 for
 * two-outcome items, half of chance for a pick among n (0.5 / n), and half of
 * (n - 1) / n for a reject among n. A full ranking of n has chance 1/n!, so
 * half of that. like_area, dislike_area and magnitude are not outcome
 * probabilities, so they get their own scales. no_preference and the implicit
 * viewed_area stay exempt (threshold 0, never surprising).
 */
export function surpriseThreshold(e: Evidence): number {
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
}
