// Utility matrix, greedy shortlist, P_best, regret, risk, stop rule and next
// question. The greedy shortlist and question choice read the noise-free util.u;
// P_best, regret and risk read one noisy matrix, util.noisy, over the candidate
// set C (attachNoisy).
import {
  C_T_INDEX,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  bestPerSample,
  clamp01,
  compareIds,
  distinguishingParam,
  expectedUtility,
  flaggedAreas,
  informationShare,
  isScorable,
  itemEpsilon,
  maskOf,
  preMoveEss,
  topFeasible,
  weightedMedian,
} from "./belief.js";
import { haversineMeters } from "../domain/geo.js";
import { likelihood, predictive } from "./evidence.js";
import { breakdownAt, medianFeasibleArea, subtractBreakdown, winShare } from "./explain.js";
import { NEAR_PRICE_POINT_M } from "../domain/rent.js";
import {
  TRAVEL_NOISE_MIN_MINUTES,
  TRAVEL_NOISE_SHARE,
  areaTerms,
  capHours,
  monthlyHours,
  travelHours,
  travelNoiseSd,
} from "./features.js";
import { createRng } from "./rng.js";
import {
  FEATURE_KEYS,
  PARAM_COUNT,
  type AreaConfidence,
  type AreaContext,
  type AreaFeatures,
  type AreaSafety,
  type Belief,
  type BuildUtilities,
  type CrimeBand,
  type EngineDefaults,
  type Evidence,
  type GreedyShortlist,
  type ModelParams,
  type NextQuestion,
  type NoisyUtilities,
  type PBest,
  type Profile,
  type ProfileResult,
  type Recommend,
  type RecommendOptions,
  type Recommendation,
  type RiskOfSet,
  type ShortlistItem,
  type UtilityMatrix,
} from "./types.js";

/** Unreachable areas carry NaN minutes in the context; a shortlist item reports them as null. */
const minutesOrNull = (v: number | undefined): number | null =>
  v !== undefined && Number.isFinite(v) ? v : null;

export const DEFAULTS: EngineDefaults = {
  samples: 4000,
  shortlistSize: 5,
  stopRiskShare: 0.01,
  maxQuestions: 6,
  minEvoiShare: 0.001,
  surpriseThreshold: 0.15,
  sigmaRentNear: 0.08,
  sigmaRentFar: 0.12,
  travelNoiseShare: TRAVEL_NOISE_SHARE,
  travelNoiseMinMinutes: TRAVEL_NOISE_MIN_MINUTES,
  essFloor: 200,
};
/** Rent noise correlation of two areas in one ward, when ModelParams.rentWardCorrelation is absent. */
export const RENT_WARD_CORRELATION = 0.5;
/** Travel noise correlation of two areas to one anchor, when ModelParams.travelAnchorCorrelation is absent. */
export const TRAVEL_ANCHOR_CORRELATION = 0.4;
/** Feasible areas by expected utility in the candidate set C, besides the greedy shortlist. */
export const NOISY_CANDIDATES = 40;
/** Pair questions are formed among this many areas of C, by P_best. */
export const PAIR_POOL = 6;
/** One-way minutes saved in the time_tradeoff probe. */
export const TRADEOFF_PROBE_MINUTES = 10;
/** The probe's yen is rounded to this, so it reads as a plain figure. */
export const TRADEOFF_PROBE_ROUND_YEN = 100;

const NF = FEATURE_KEYS.length;
/** Phi^-1(0.9): the p10 and p90 of a standard normal are -/+ this. */
const Z90 = 1.2815515655446004;

/** Noise-free U for every sample and area; -Infinity where U is undefined (null inputs, disconnected). */
function noiseFreeU(belief: Belief, ctx: AreaContext, profile: Profile): Float32Array {
  const nA = ctx.areas.length;
  const { scorable, hours, overBudget, overCap } = areaTerms(ctx, profile);
  const { rent, sat } = ctx;
  const u = new Float32Array(belief.n * nA);
  const w = new Float64Array(NF);
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    const c = belief.theta[row + C_T_INDEX]!;
    const lambda = belief.theta[row + LAMBDA_B_INDEX]!;
    const gamma = belief.theta[row + GAMMA_INDEX]!;
    for (let j = 0; j < NF; j++) w[j] = belief.theta[row + FEATURE_OFFSET + j]!;
    const gammaC = gamma * c;
    const out = i * nA;
    for (let a = 0; a < nA; a++) {
      if (!scorable[a]) {
        u[out + a] = -Infinity;
        continue;
      }
      let v = -rent[a]! - c * hours[a]! - lambda * overBudget[a]! - gammaC * overCap[a]!;
      const s = a * NF;
      for (let j = 0; j < NF; j++) v += w[j]! * sat[s + j]!;
      u[out + a] = v;
    }
  }
  return u;
}

/** Per-area seed so the noise draws z for (sample, area) do not depend on which areas are requested. */
function areaSeed(seed: number, a: number): number {
  return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35)) >>> 0;
}

const WARD_SALT = 0x5bd1e995;
const ANCHOR_SALT = 0x27d4eb2f;

/** Seed of a shared stream (one ward, one anchor) from its key: FNV-1a of the key mixed with the salted seed. */
function keySeed(seed: number, salt: number, key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return (Math.imul((seed ^ salt) >>> 0, 0x85ebca6b) ^ h) >>> 0;
}

/** n shared normals per key, generated once per call; the same key always gives the same stream. */
function sharedNormals(seed: number, salt: number, n: number): (key: string) => Float64Array {
  const cache = new Map<string, Float64Array>();
  return (key) => {
    let z = cache.get(key);
    if (!z) {
      const rng = createRng(keySeed(seed, salt, key));
      z = new Float64Array(n);
      for (let i = 0; i < n; i++) z[i] = rng.normal();
      cache.set(key, z);
    }
    return z;
  };
}

/**
 * Noisy U for the given areas: R_i = R exp(sigma z_R - sigma^2 / 2)
 * (mean-preserving), t_im = max(1, t + sd(t) z_T,m) (clamped at 1 minute).
 * z_R = sqrt(rho_w) z_ward + sqrt(1 - rho_w) z_area and z_T,m =
 * sqrt(rho_a) z_anchor,m + sqrt(1 - rho_a) z_area,m. rho is the correlation
 * between two areas (what a fit on residuals measures), so the loading on the
 * shared draw is its square root. The shared draws come from streams keyed by
 * ward code and anchor id, so an area's draws still do not depend on which
 * other areas are requested.
 */
export const noisyUtilities: NoisyUtilities = (belief, ctx, profile, seed, areaIdx) => {
  const nC = areaIdx.length;
  const u = new Float32Array(belief.n * nC);
  const terms = areaTerms(ctx, profile);
  const caps = capHours(profile);
  const B = profile.budget?.value;
  const nM = ctx.minutes.length;
  const mins: number[] = new Array(nM).fill(0);
  const rhoW = ctx.rentWardCorrelation ?? RENT_WARD_CORRELATION;
  const rhoA = ctx.travelAnchorCorrelation ?? TRAVEL_ANCHOR_CORRELATION;
  const [sharedW, ownW] = [Math.sqrt(rhoW), Math.sqrt(1 - rhoW)];
  const [sharedA, ownA] = [Math.sqrt(rhoA), Math.sqrt(1 - rhoA)];
  const wardZ = sharedNormals(seed, WARD_SALT, belief.n);
  const anchorStream = sharedNormals(seed, ANCHOR_SALT, belief.n);
  const anchorZ = profile.anchors.slice(0, nM).map((anchor) => anchorStream(anchor.id));
  for (let col = 0; col < nC; col++) {
    const a = areaIdx[col]!;
    if (!terms.scorable[a]) {
      for (let i = 0; i < belief.n; i++) u[i * nC + col] = -Infinity;
      continue;
    }
    const rng = createRng(areaSeed(seed, a));
    const zWard = wardZ(ctx.areas[a]!.ward_code);
    const sigma = ctx.sigmaRent[a]!;
    const sd = ctx.minutes.map((row) => travelNoiseSd(ctx, a, row[a]!));
    const s = a * NF;
    for (let i = 0; i < belief.n; i++) {
      const zR = sharedW * zWard[i]! + ownW * rng.normal();
      const rent = ctx.rent[a]! * Math.exp(sigma * zR - (sigma * sigma) / 2);
      for (let m = 0; m < nM; m++) {
        const zT = sharedA * (anchorZ[m]?.[i] ?? 0) + ownA * rng.normal();
        mins[m] = Math.max(1, ctx.minutes[m]![a]! + sd[m]! * zT);
      }
      const th = travelHours(mins, profile, caps);
      const row = i * PARAM_COUNT;
      const c = belief.theta[row + C_T_INDEX]!;
      let v =
        -rent -
        c * th.hours -
        belief.theta[row + LAMBDA_B_INDEX]! * (B !== undefined ? Math.max(0, rent - B) : 0) -
        belief.theta[row + GAMMA_INDEX]! * c * th.overCap;
      for (let j = 0; j < NF; j++) v += belief.theta[row + FEATURE_OFFSET + j]! * ctx.sat[s + j]!;
      u[i * nC + col] = v;
    }
  }
  return { areaIdx: Int32Array.from(areaIdx), u };
};

/** Noise-free utilities only; util.noisy is empty until attachNoisy. */
export function noiseFreeUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): UtilityMatrix {
  return {
    u: noiseFreeU(belief, ctx, profile),
    nSamples: belief.n,
    nAreas: ctx.areas.length,
    noisy: { areaIdx: new Int32Array(0), u: new Float32Array(0) },
  };
}

/** C = the top NOISY_CANDIDATES feasible areas by expected utility, then any greedy pick not among them. */
export function candidateSet(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
  shared?: Shared,
): number[] {
  const c = topFeasible(util, weights, feasible, NOISY_CANDIDATES, shared?.eu);
  for (const a of shared?.picks ?? greedyShortlist(util, weights, feasible, k))
    if (!c.includes(a)) c.push(a);
  return c;
}

/** What building C already computed from (weights, k), which recommend would otherwise compute again on the same util. */
interface Shared {
  k: number;
  weights: Float64Array;
  feasible: Uint8Array;
  eu: Float64Array;
  picks: number[];
}
const sharedByNoisy = new WeakMap<object, Shared>();

/** util with util.noisy over C for the belief's weights and a shortlist of k. */
export function attachNoisy(
  util: UtilityMatrix,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  k: number,
): UtilityMatrix {
  const shared: Shared = {
    k,
    weights: belief.weights,
    feasible: ctx.feasible,
    eu: expectedUtility(util, belief.weights),
    picks: greedyShortlist(util, belief.weights, ctx.feasible, k),
  };
  const noisy = noisyUtilities(
    belief,
    ctx,
    profile,
    seed,
    candidateSet(util, belief.weights, ctx.feasible, k, shared),
  );
  sharedByNoisy.set(noisy, shared);
  return { ...util, noisy };
}

/** The shortlist picks and expected utilities of (weights, feasible, k) on this util, from attachNoisy when it made them for the same inputs. */
function sharedFor(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
): Shared | undefined {
  const s = sharedByNoisy.get(util.noisy);
  return s && s.weights === weights && s.feasible === feasible && s.k === k ? s : undefined;
}

/** Noise-free utilities plus the noisy matrix over C for the default shortlist size. */
export const buildUtilities: BuildUtilities = (belief, ctx, profile, seed) =>
  attachNoisy(
    noiseFreeUtilities(belief, ctx, profile),
    belief,
    ctx,
    profile,
    seed,
    DEFAULTS.shortlistSize,
  );

/** Per-sample maximum of the noisy u over the feasible areas of C (-Infinity when none). */
function maxOverCandidates(util: UtilityMatrix, feasible: Uint8Array): Float64Array {
  const { areaIdx, u } = util.noisy;
  const nC = areaIdx.length;
  const out = new Float64Array(util.nSamples).fill(-Infinity);
  for (let i = 0; i < util.nSamples; i++) {
    let m = -Infinity;
    for (let c = 0; c < nC; c++)
      if (feasible[areaIdx[c]!] && u[i * nC + c]! > m) m = u[i * nC + c]!;
    out[i] = m;
  }
  return out;
}

/** Column of each area in util.noisy; -1 when the area is not in C. */
function noisyColumns(util: UtilityMatrix, areas: readonly number[]): number[] {
  return areas.map((a) => util.noisy.areaIdx.indexOf(a));
}

/** Greedy maximisation of EUS(S) over feasible areas, min(k, |F|) picks. Returns picks in greedy order. */
export const greedyShortlist: GreedyShortlist = (util, weights, feasible, k) => {
  const nA = util.nAreas;
  const cur = new Float64Array(util.nSamples).fill(-Infinity);
  const chosen: number[] = [];
  const candidates: number[] = [];
  for (let a = 0; a < nA; a++) if (feasible[a] && Number.isFinite(util.u[a]!)) candidates.push(a);
  const picks = Math.min(Math.max(0, Math.floor(k)), candidates.length);
  const gain = new Float64Array(candidates.length);
  for (let step = 0; step < picks; step++) {
    gain.fill(0);
    for (let i = 0; i < util.nSamples; i++) {
      const row = i * nA;
      const w = weights[i]!;
      const c = cur[i]!;
      for (let k = 0; k < candidates.length; k++) {
        const x = util.u[row + candidates[k]!]!;
        gain[k] = gain[k]! + w * (x > c ? x : c);
      }
    }
    let best = -1;
    let bestVal = -Infinity;
    for (let k = 0; k < candidates.length; k++) {
      const a = candidates[k]!;
      if (chosen.includes(a)) continue;
      if (gain[k]! > bestVal) {
        bestVal = gain[k]!;
        best = a;
      }
    }
    if (best < 0) break;
    chosen.push(best);
    for (let i = 0; i < util.nSamples; i++) {
      const x = util.u[i * nA + best]!;
      if (x > cur[i]!) cur[i] = x;
    }
  }
  return chosen;
};

/** P_best over the feasible areas of C, noisy; zero elsewhere; sums to 1 when any are feasible. */
export const pBest: PBest = (util, weights, feasible) => {
  const out = new Float64Array(util.nAreas);
  const { areaIdx, u } = util.noisy;
  const nC = areaIdx.length;
  for (let i = 0; i < util.nSamples; i++) {
    let best = -1;
    let bestVal = -Infinity;
    for (let c = 0; c < nC; c++) {
      if (!feasible[areaIdx[c]!]) continue;
      const v = u[i * nC + c]!;
      if (best < 0 || v > bestVal) {
        best = c;
        bestVal = v;
      }
    }
    if (best >= 0) out[areaIdx[best]!] = out[areaIdx[best]!]! + weights[i]!;
  }
  return out;
};

/**
 * Risk(S) = sum_i pi_i (max_C u_i - max_S u_i) on the noisy matrix over C.
 * Members of S outside C are ignored. 0 when nothing in C is feasible.
 */
export const riskOfSet: RiskOfSet = (util, weights, feasible, set) => {
  const maxC = maxOverCandidates(util, feasible);
  const nC = util.noisy.areaIdx.length;
  const cols = noisyColumns(util, set).filter((c) => c >= 0);
  let risk = 0;
  for (let i = 0; i < util.nSamples; i++) {
    if (!Number.isFinite(maxC[i]!)) continue;
    let m = -Infinity;
    for (const c of cols) if (util.noisy.u[i * nC + c]! > m) m = util.noisy.u[i * nC + c]!;
    if (!Number.isFinite(m)) return Infinity; // empty set against a non-empty C
    risk += weights[i]! * Math.max(0, maxC[i]! - m);
  }
  return risk;
};

/** Noise-free P(a beats b) under the weights; ties count half. */
export function pABeatsB(util: UtilityMatrix, weights: Float64Array, a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < util.nSamples; i++) {
    const x = util.u[i * util.nAreas + a]!;
    const y = util.u[i * util.nAreas + b]!;
    p += weights[i]! * winShare(x, y);
  }
  return p;
}

/** Profile facts the engine still needs, in asking order. trips_per_week is required by the anchor schema. */
function factsMissing(profile: Profile, hasKnownLayout: boolean): ProfileResult["missing"] {
  const missing: ProfileResult["missing"] = [];
  if (profile.anchors.length === 0) missing.push("anchor");
  if (profile.anchors.some((a) => !(a.tripsPerWeek > 0))) missing.push("trips_per_week");
  if (!hasKnownLayout) missing.push("layout");
  if (!profile.budget) missing.push("budget");
  return missing;
}

/** The facts missing from a profile; any layout it names counts as given. */
export function missingFacts(profile: Profile): ProfileResult["missing"] {
  return factsMissing(profile, Boolean(profile.layout));
}

/** The facts missing from a profile, where a layout the params do not know counts as missing too. */
export function missingFactsFor(
  profile: Profile,
  params: Pick<ModelParams, "layoutAreaSqm">,
): ProfileResult["missing"] {
  const hasKnownLayout = profile.layout
    ? params.layoutAreaSqm[profile.layout] !== undefined
    : false;
  return factsMissing(profile, hasKnownLayout);
}

function rentBasis(area: AreaFeatures): AreaConfidence["rent"] {
  if (area.land_value_yen_per_sqm == null || area.land_price_used_fallback === true) {
    return "ward_fallback";
  }
  const nearest = area.land_value_nearest_m;
  if (nearest != null && nearest <= NEAR_PRICE_POINT_M) return "near_price_point";
  return "distant_price_point";
}

function confidenceOf(a: number, ctx: AreaContext, profile: Profile): AreaConfidence {
  const area = ctx.areas[a]!;
  const t1 = ctx.minutes[0]?.[a];
  return {
    rent: rentBasis(area),
    landValueNearestM: area.land_value_nearest_m,
    access: area.access_confidence,
    commuteBandMinutes: t1 !== undefined && Number.isFinite(t1) ? travelNoiseSd(ctx, a, t1) : 0,
    lateReturnNotCovered: profile.anchors.some((x) => x.lateReturn === true),
    imputed: FEATURE_KEYS.filter((_, j) => ctx.imputed[a * NF + j] === 1),
  };
}

/** p10 and p90 of the mean-preserving lognormal rent R exp(sigma z - sigma^2 / 2). */
function rentRange(a: number, ctx: AreaContext): [number, number] {
  const r = ctx.rent[a]!;
  const s = ctx.sigmaRent[a]!;
  return [r * Math.exp(-s * Z90 - (s * s) / 2), r * Math.exp(s * Z90 - (s * s) / 2)];
}

/** p10 and p90 of the main anchor's minutes under the travel noise, floored at 1 minute as the noisy draws are. */
function commuteRange(a: number, ctx: AreaContext): [number, number] | null {
  const t = ctx.minutes[0]?.[a];
  if (t === undefined || !Number.isFinite(t)) return null;
  const sd = travelNoiseSd(ctx, a, t);
  return [Math.max(1, t - Z90 * sd), Math.max(1, t + Z90 * sd)];
}

interface CrimeCuts {
  low: number;
  high: number;
}

/** Tercile cut points of the known crime rates; areas rank against each other, so business districts do not distort the bands. */
function crimeCuts(areas: readonly AreaFeatures[]): CrimeCuts | null {
  const rates = areas.flatMap((a) =>
    a.crime_per_1k != null && Number.isFinite(a.crime_per_1k) ? [a.crime_per_1k] : [],
  );
  if (rates.length < 3) return null;
  rates.sort((x, y) => x - y);
  return {
    low: rates[Math.floor(rates.length / 3)]!,
    high: rates[Math.floor((2 * rates.length) / 3)]!,
  };
}

function crimeBandOf(rate: number | null | undefined, cuts: CrimeCuts | null): CrimeBand | null {
  if (rate == null || !cuts) return null;
  if (rate < cuts.low) return "low";
  if (rate >= cuts.high) return "high";
  return "typical";
}

function safetyOf(area: AreaFeatures, cuts: CrimeCuts | null): AreaSafety | null {
  const crimeBand = crimeBandOf(area.crime_per_1k, cuts);
  const quakeRank = area.quake_rank ?? null;
  const floodShare = area.flood_share ?? null;
  if (quakeRank === null && floodShare === null && crimeBand === null) return null;
  return { quakeRank, floodShare, crimeBand };
}

/** A like-for-like area is this close, in metres. */
export const SIMILAR_RADIUS_M = 1500;
/** Cosine of two areas' saturation vectors from which they count as alike. */
export const SIMILAR_COSINE = 0.95;
/** Expected utility within this share of scale counts as the same value. */
export const SIMILAR_VALUE_SHARE = 0.01;
/** At most this many alternatives per shortlist item. */
export const SIMILAR_MAX = 2;

function cosine(sat: Float64Array, a: number, b: number): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let j = 0; j < NF; j++) {
    const x = sat[a * NF + j]!;
    const y = sat[b * NF + j]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** Feasible areas near `a`, off the shortlist, alike in what they offer and worth the same; nearest first. */
function similarNearby(
  a: number,
  picks: readonly number[],
  eu: Float64Array,
  ctx: AreaContext,
): string[] {
  const here = ctx.areas[a]!;
  const found: { id: string; d: number }[] = [];
  for (let b = 0; b < ctx.areas.length; b++) {
    if (b === a || picks.includes(b) || !ctx.feasible[b] || !Number.isFinite(eu[b]!)) continue;
    if (Math.abs(eu[b]! - eu[a]!) > SIMILAR_VALUE_SHARE * ctx.scale) continue;
    const other = ctx.areas[b]!;
    const d = haversineMeters(here.lat, here.lon, other.lat, other.lon);
    if (d <= SIMILAR_RADIUS_M && cosine(ctx.sat, a, b) >= SIMILAR_COSINE)
      found.push({ id: other.locality_id, d });
  }
  found.sort((x, y) => x.d - y.d || compareIds(x.id, y.id));
  return found.slice(0, SIMILAR_MAX).map((f) => f.id);
}

/**
 * Among the top NOISY_CANDIDATES feasible areas by expected utility, the
 * cheapest and the closest that can still win (pBest > 0), and the best one
 * the shortlist left out. Ties go to the higher expected utility.
 */
function paretoPicks(
  eu: Float64Array,
  pb: Float64Array,
  picks: readonly number[],
  ctx: AreaContext,
  hours: Float64Array,
  hasAnchors: boolean,
): Recommendation["pareto"] {
  const top = flaggedAreas(ctx.feasible)
    .filter((a) => Number.isFinite(eu[a]!))
    .sort((x, y) => eu[y]! - eu[x]! || x - y)
    .slice(0, NOISY_CANDIDATES);
  const live = top.filter((a) => pb[a]! > 0);
  const lowest = (pool: readonly number[], by: (a: number) => number): string | null => {
    let best = -1;
    for (const a of pool) if (best < 0 || by(a) < by(best)) best = a;
    return best < 0 ? null : ctx.areas[best]!.locality_id;
  };
  const balanced = top.find((a) => !picks.includes(a));
  return {
    cheapest: lowest(live, (a) => ctx.rent[a]!),
    closest: hasAnchors ? lowest(live, (a) => hours[a]!) : null,
    balanced: balanced === undefined ? null : ctx.areas[balanced]!.locality_id,
  };
}

/** Weighted regret of a shortlist pick on the noisy matrix over C; a pick outside C (column < 0) has none. */
function regretOf(
  column: number,
  util: UtilityMatrix,
  weights: Float64Array,
  maxC: Float64Array,
): number {
  if (column < 0) return 0;
  const nC = util.noisy.areaIdx.length;
  let regret = 0;
  for (let i = 0; i < util.nSamples; i++) {
    if (Number.isFinite(maxC[i]!)) {
      regret += weights[i]! * Math.max(0, maxC[i]! - util.noisy.u[i * nC + column]!);
    }
  }
  return regret;
}

/** The shortlist items, one per pick, in greedy order. */
function shortlistItems(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  picks: readonly number[],
  pb: Float64Array,
  eu: Float64Array,
): ShortlistItem[] {
  const maxC = maxOverCandidates(util, ctx.feasible);
  const columns = noisyColumns(util, picks);
  const bestInPicks = bestPerSample(util, picks);
  const medianIdx = medianFeasibleArea(belief, ctx, profile);
  const medianBreakdown = medianIdx >= 0 ? breakdownAt(medianIdx, belief, ctx, profile) : null;
  const terms = areaTerms(ctx, profile);
  const cuts = crimeCuts(ctx.areas);

  return picks.map((a, rank) => {
    const area = ctx.areas[a]!;
    const breakdown = breakdownAt(a, belief, ctx, profile);
    const role = picks.length > 1 ? distinguishingParam(belief, maskOf(bestInPicks, a)) : null;
    return {
      localityId: area.locality_id,
      nameEn: area.name_en,
      nameJa: area.name_ja,
      wardNameEn: area.ward_name_en,
      lat: area.lat,
      lon: area.lon,
      nearestStation: area.nearest_station_name_ja
        ? { nameJa: area.nearest_station_name_ja, nameEn: area.nearest_station_name_en ?? null }
        : null,
      safety: safetyOf(area, cuts),
      rentYen: ctx.rent[a]!,
      rentRange: rentRange(a, ctx),
      commuteMinutes: ctx.minutes[0]?.[a] ?? null,
      commuteRange: commuteRange(a, ctx),
      commuteMinutesByAnchor: Object.fromEntries(
        profile.anchors.map((anchor, m) => [anchor.id, minutesOrNull(ctx.minutes[m]?.[a])]),
      ),
      monthlyTravelHours: terms.hours[a]!,
      pBest: pb[a]!,
      regretYen: regretOf(columns[rank]!, util, belief.weights, maxC),
      role: role ? { param: role.param, direction: role.direction } : null,
      breakdown,
      vsMedian: subtractBreakdown(breakdown, medianBreakdown ?? breakdown),
      confidence: confidenceOf(a, ctx, profile),
      similarNearby: similarNearby(a, picks, eu, ctx),
    };
  });
}

interface StopInput {
  hasMissingFacts: boolean;
  hasConflict: boolean;
  questionsAsked: number;
  maxQuestions: number;
  riskLow: boolean;
  evoiLow: boolean;
  canAsk: boolean;
}

/**
 * Stop at the question limit, or once the best question is worth less than
 * minEvoiShare of scale while the pre-move ESS is trustworthy. A missing
 * profile fact or an open conflict is always asked about. riskYen only labels
 * the stop and is reported unchanged.
 */
function stopDecision(input: StopInput): Pick<Recommendation, "shouldStop" | "stopReason"> {
  if (input.hasMissingFacts || input.hasConflict) return { shouldStop: false, stopReason: null };
  if (input.questionsAsked >= input.maxQuestions) {
    return {
      shouldStop: true,
      stopReason: input.riskLow ? "risk_below_threshold" : "question_limit",
    };
  }
  if (input.evoiLow) return { shouldStop: true, stopReason: "nothing_left_to_learn" };
  if (!input.canAsk) {
    return { shouldStop: true, stopReason: input.riskLow ? "risk_below_threshold" : null };
  }
  return { shouldStop: false, stopReason: null };
}

/** "If I'm wrong about you": the area that is best most often in the samples where the top pick is not. */
function alternativeOf(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  top: number,
): Recommendation["alternative"] {
  const winners = bestPerSample(util, flaggedAreas(ctx.feasible));
  const wins = new Float64Array(util.nAreas);
  for (let i = 0; i < util.nSamples; i++) {
    const winner = winners[i]!;
    if (winner >= 0 && winner !== top) wins[winner] = wins[winner]! + belief.weights[i]!;
  }
  let alt = -1;
  for (let a = 0; a < util.nAreas; a++)
    if (wins[a]! > 0 && (alt < 0 || wins[a]! > wins[alt]!)) alt = a;
  if (alt < 0) return null;
  const d = distinguishingParam(belief, maskOf(winners, alt));
  if (!d) return null;
  return { localityId: ctx.areas[alt]!.locality_id, weight: wins[alt]!, param: d.param };
}

export const recommend: Recommend = (belief, util, ctx, profile, opts) => {
  const { defaults, log = [] } = opts;
  const k = Math.max(0, Math.floor(opts.k));
  const weights = belief.weights;
  let feasibleCount = 0;
  for (let a = 0; a < util.nAreas; a++) if (ctx.feasible[a] && isScorable(util, a)) feasibleCount++;

  const shared = sharedFor(util, weights, ctx.feasible, k);
  const picks = shared ? [...shared.picks] : greedyShortlist(util, weights, ctx.feasible, k);
  const pb = pBest(util, weights, ctx.feasible);
  const eu = shared?.eu ?? expectedUtility(util, weights);
  const terms = areaTerms(ctx, profile);

  const items = shortlistItems(belief, util, ctx, profile, picks, pb, eu);
  const order = picks.map((a, rank) => ({ a, rank }));
  order.sort((x, y) => pb[y.a]! - pb[x.a]! || x.rank - y.rank);
  const shortlist = order.map(({ rank }) => items[rank]!);
  const ordered = order.map(({ a }) => a);

  const riskYen = picks.length > 0 ? riskOfSet(util, weights, ctx.feasible, picks) : 0;
  const missing = missingFacts(profile);
  const best = ordered.length >= 2 ? bestQuestion(belief, util, ctx, profile, pb, log) : null;
  const riskLow = picks.length > 0 && riskYen < defaults.stopRiskShare * ctx.scale;
  const evoiLow =
    (best === null || best.evoiYen < defaults.minEvoiShare * ctx.scale) &&
    preMoveEss(belief) >= defaults.essFloor;
  const { shouldStop, stopReason } = stopDecision({
    hasMissingFacts: missing.length > 0,
    hasConflict: opts.conflict !== null,
    questionsAsked: opts.questionsAsked,
    maxQuestions: defaults.maxQuestions,
    riskLow,
    evoiLow,
    canAsk: best !== null,
  });

  return {
    shortlist,
    feasibleCount,
    riskYen,
    shouldStop,
    stopReason,
    nextQuestion: nextQuestionOf(opts, missing, shouldStop, best, ordered, ctx),
    excluded: { ...ctx.excluded },
    alternative: ordered.length > 0 ? alternativeOf(belief, util, ctx, ordered[0]!) : null,
    pareto: paretoPicks(eu, pb, picks, ctx, terms.hours, profile.anchors.length > 0),
    ess: preMoveEss(belief),
    informationShare: informationShare(belief, opts.priorWidths),
    // One answer narrows one of ~17 parameters, so a width-share threshold would
    // call almost every real session prior-driven.
    priorDriven: !log.some((e) => e.source !== "implicit"),
  };
};

function nextQuestionOf(
  opts: RecommendOptions,
  missing: ProfileResult["missing"],
  shouldStop: boolean,
  best: { question: AskableQuestion } | null,
  ordered: readonly number[],
  ctx: AreaContext,
): NextQuestion | null {
  if (opts.conflict) return { kind: "clarify_conflict", ...opts.conflict };
  if (missing.length > 0) return { kind: "profile_fact", missing: missing[0]! };
  if (shouldStop || !best) return null;
  if (opts.questionsAsked === 0) {
    return { kind: "pick_from_shortlist", set: ordered.map((a) => ctx.areas[a]!.locality_id) };
  }
  return best.question;
}

/** Hypothetical answers are logged as the direct routes would log them. */
const TAP = { strength: "normal", source: "tap" } as const;

type AskableQuestion = Extract<NextQuestion, { kind: "pair" | "time_tradeoff" }>;

/** A question the engine could ask: its answers as hypothetical taps, and the question given its EVOI. */
interface Probe {
  answers: Evidence[];
  question: (evoiYen: number) => AskableQuestion;
}

/** The candidate with the highest EVOI, first in candidate order on ties; null when there is none. */
function bestQuestion(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pb: Float64Array,
  log: readonly Evidence[],
): { question: AskableQuestion; evoiYen: number } | null {
  const cols = Array.from(util.noisy.areaIdx).filter((a) => ctx.feasible[a]);
  if (cols.length === 0) return null;
  const now = bestExpectedUtility(util, belief.weights, cols);
  let best: { probe: Probe; value: number } | null = null;
  for (const probe of candidateQuestions(belief, util, ctx, profile, pb, cols, log)) {
    // EVOI >= 0 in exact arithmetic; the clamp drops rounding residue.
    const value = Math.max(
      0,
      valueAfterAnswer(probe.answers, belief, util, ctx, profile, cols) - now,
    );
    if (!best || value > best.value) best = { probe, value };
  }
  return best ? { question: best.probe.question(best.value), evoiYen: best.value } : null;
}

/**
 * Pairs among the top PAIR_POOL feasible areas of C by P_best, skipping any
 * already in the log as prefer_area (either order), plus one time_tradeoff
 * probe priced at the posterior-median c_T (P(accept) near one half).
 */
function candidateQuestions(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pb: Float64Array,
  cols: readonly number[],
  log: readonly Evidence[],
): Probe[] {
  const asked = new Set<string>();
  for (const e of log) if (e.type === "prefer_area") asked.add([e.a, e.b].sort().join("|"));
  const pool = [...cols].sort((x, y) => pb[y]! - pb[x]! || x - y).slice(0, PAIR_POOL);
  const probes: Probe[] = [];
  for (let x = 0; x < pool.length; x++) {
    for (let y = x + 1; y < pool.length; y++) {
      const a = ctx.areas[pool[x]!]!.locality_id;
      const b = ctx.areas[pool[y]!]!.locality_id;
      if (asked.has([a, b].sort().join("|"))) continue;
      const ia = pool[x]!;
      const ib = pool[y]!;
      probes.push({
        answers: [
          { ...TAP, type: "prefer_area", a, b },
          { ...TAP, type: "prefer_area", a: b, b: a },
        ],
        question: (evoiYen) => ({
          kind: "pair",
          a,
          b,
          pABeatsB: pABeatsB(util, belief.weights, ia, ib),
          evoiYen,
        }),
      });
    }
  }
  const trips = profile.anchors[0]?.tripsPerWeek;
  if (trips !== undefined && trips > 0) {
    const minutes = TRADEOFF_PROBE_MINUTES;
    const raw = weightedMedian(belief, C_T_INDEX) * monthlyHours(minutes, trips);
    const yen = Math.max(
      TRADEOFF_PROBE_ROUND_YEN,
      Math.round(raw / TRADEOFF_PROBE_ROUND_YEN) * TRADEOFF_PROBE_ROUND_YEN,
    );
    probes.push({
      answers: [true, false].map((accept): Evidence => ({
        ...TAP,
        type: "time_tradeoff",
        yen,
        minutes,
        accept,
      })),
      question: (evoiYen) => ({ kind: "time_tradeoff", yen, minutes, evoiYen }),
    });
  }
  return probes;
}

/**
 * sum_ans P(ans) max_x E[U_x | ans], x over `cols`, noise-free u; EVOI is this
 * minus max_x E[U_x].
 * pi(. | ans) is proportional to w ((1 - eps) L_ans + eps), the update replay
 * would make for a tap. P(ans) is predictive() normalised over the answers:
 * with the lapse floor the predictives of complementary answers sum to
 * 1 + eps, and normalising keeps sum_ans P(ans) pi(. | ans) = pi, so EVOI >= 0.
 */
function valueAfterAnswer(
  answers: readonly Evidence[],
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  cols: readonly number[],
): number {
  const n = belief.n;
  const L = new Float64Array(n);
  const post = new Float64Array(n);
  const p: number[] = [];
  const bestGiven: number[] = [];
  for (const ans of answers) {
    L.fill(0);
    likelihood(ans, belief, util, ctx, profile, L);
    const eps = itemEpsilon(ans);
    const pAns = predictive(belief.weights, L, eps);
    for (let i = 0; i < n; i++) {
      const l = clamp01(L[i]!);
      post[i] = (belief.weights[i]! * ((1 - eps) * l + eps)) / pAns;
    }
    p.push(pAns);
    bestGiven.push(bestExpectedUtility(util, post, cols));
  }
  const total = p.reduce((s, x) => s + x, 0);
  return p.reduce((s, x, k) => s + (x / total) * bestGiven[k]!, 0);
}

/** max over `cols` of the weighted expected noise-free utility (weights summing to 1). */
function bestExpectedUtility(
  util: UtilityMatrix,
  weights: Float64Array,
  cols: readonly number[],
): number {
  const nA = util.nAreas;
  const eu = new Float64Array(cols.length);
  for (let i = 0; i < util.nSamples; i++) {
    const w = weights[i]!;
    if (w === 0) continue;
    const row = i * nA;
    for (let c = 0; c < cols.length; c++) eu[c] = eu[c]! + w * util.u[row + cols[c]!]!;
  }
  let max = -Infinity;
  for (let c = 0; c < cols.length; c++) if (eu[c]! > max) max = eu[c]!;
  return max;
}
