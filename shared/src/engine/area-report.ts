// What a shortlist item reports about its area besides the utility: how sure
// the inputs are, ranges, safety, look-alikes and the other ways to read the answer.
import { haversineMeters } from "../domain/geo.js";
import { NEAR_PRICE_POINT_M } from "../domain/rent.js";
import { travelNoiseSd } from "./firm-limits.js";
import { NOISY_CANDIDATES, rankFeasible } from "./utility.js";
import {
  FEATURE_KEYS,
  type AreaConfidence,
  type AreaContext,
  type AreaFeatures,
  type AreaSafety,
  type CrimeBand,
  type FeatureKey,
  type Profile,
  type Recommendation,
} from "./types.js";

const NF = FEATURE_KEYS.length;
/** Phi^-1(0.9): the p10 and p90 of a standard normal are -/+ this. */
const Z90 = 1.2815515655446004;
/** A like-for-like area is this close, in metres. */
const SIMILAR_RADIUS_M = 1500;
/** Cosine of two areas' saturation vectors from which they count as alike. */
const SIMILAR_COSINE = 0.95;
/** Expected utility within this share of scale counts as the same value. */
const SIMILAR_VALUE_SHARE = 0.01;
/** At most this many alternatives per shortlist item. */
const SIMILAR_MAX = 2;

/** Unreachable areas carry NaN minutes in the context; a shortlist item reports them as null. */
export function minutesOrNull(v: number | undefined): number | null {
  return v !== undefined && Number.isFinite(v) ? v : null;
}

function rentConfidence(area: AreaFeatures): AreaConfidence["rent"] {
  if (area.land_value_yen_per_sqm == null || area.land_price_used_fallback === true)
    return "ward_fallback";
  if (area.land_value_nearest_m != null && area.land_value_nearest_m <= NEAR_PRICE_POINT_M)
    return "near_price_point";
  return "distant_price_point";
}

export function confidenceOf(a: number, ctx: AreaContext, profile: Profile): AreaConfidence {
  const area = ctx.areas[a]!;
  const t1 = minutesOrNull(ctx.minutes[0]?.[a]);
  return {
    rent: rentConfidence(area),
    landValueNearestM: area.land_value_nearest_m,
    access: area.access_confidence,
    commuteBandMinutes: t1 !== null ? travelNoiseSd(ctx, a, t1) : 0,
    lateReturnNotCovered: profile.anchors.some((x) => x.lateReturn === true),
    imputed: FEATURE_KEYS.filter((_, j) => ctx.imputed[a * NF + j] === 1) as FeatureKey[],
  };
}

/** p10 and p90 of the mean-preserving lognormal rent R exp(sigma z - sigma^2 / 2). */
export function rentRange(a: number, ctx: AreaContext): [number, number] {
  const r = ctx.rent[a]!;
  const s = ctx.sigmaRent[a]!;
  return [r * Math.exp(-s * Z90 - (s * s) / 2), r * Math.exp(s * Z90 - (s * s) / 2)];
}

/** p10 and p90 of the main anchor's minutes under the travel noise, floored at 1 minute as the noisy draws are. */
export function commuteRange(a: number, ctx: AreaContext): [number, number] | null {
  const t = minutesOrNull(ctx.minutes[0]?.[a]);
  if (t === null) return null;
  const sd = travelNoiseSd(ctx, a, t);
  return [Math.max(1, t - Z90 * sd), Math.max(1, t + Z90 * sd)];
}

type CrimeCuts = { low: number; high: number };

/** Tercile cut points of the known crime rates; areas rank against each other, so business districts do not distort the bands. */
export function crimeCuts(areas: readonly AreaFeatures[]): CrimeCuts | null {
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

export function safetyOf(area: AreaFeatures, cuts: CrimeCuts | null): AreaSafety | null {
  const crimeBand = crimeBandOf(area.crime_per_1k, cuts);
  const quakeRank = area.quake_rank ?? null;
  const floodShare = area.flood_share ?? null;
  return quakeRank === null && floodShare === null && crimeBand === null
    ? null
    : { quakeRank, floodShare, crimeBand };
}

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

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Feasible areas near `a`, off the shortlist, alike in what they offer and worth the same; nearest first. */
export function similarNearby(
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

function lowestBy(pool: readonly number[], by: (a: number) => number): number | null {
  let best = -1;
  for (const a of pool) if (best < 0 || by(a) < by(best)) best = a;
  return best < 0 ? null : best;
}

/**
 * Among the top NOISY_CANDIDATES feasible areas by expected utility, the
 * cheapest and the closest that can still win (pBest > 0), and the best one
 * the shortlist left out. Ties go to the higher expected utility.
 */
export function paretoPicks(
  eu: Float64Array,
  pb: Float64Array,
  picks: readonly number[],
  ctx: AreaContext,
  hours: Float64Array,
  hasAnchors: boolean,
): Recommendation["pareto"] {
  const top = rankFeasible(eu, ctx.feasible).slice(0, NOISY_CANDIDATES);
  const live = top.filter((a) => pb[a]! > 0);
  const idOf = (a: number | null | undefined): string | null =>
    a == null ? null : ctx.areas[a]!.locality_id;
  return {
    cheapest: idOf(lowestBy(live, (a) => ctx.rent[a]!)),
    closest: hasAnchors ? idOf(lowestBy(live, (a) => hours[a]!)) : null,
    balanced: idOf(top.find((a) => !picks.includes(a))),
  };
}
