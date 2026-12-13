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
  type Profile,
  type Recommendation,
} from "./types.js";

const FEATURE_COUNT = FEATURE_KEYS.length;
const P90_Z_SCORE = 1.2815515655446004;
const SIMILAR_RADIUS_M = 1500;
const SIMILAR_COSINE = 0.95;
const SIMILAR_VALUE_SHARE = 0.01;
const SIMILAR_MAX = 2;

export function minutesOrNull(minutes: number | undefined): number | null {
  return minutes !== undefined && Number.isFinite(minutes) ? minutes : null;
}

function rentConfidence(area: AreaFeatures): AreaConfidence["rent"] {
  if (area.land_value_yen_per_sqm == null || area.land_price_used_fallback === true) {
    return "ward_fallback";
  }
  if (area.land_value_nearest_m != null && area.land_value_nearest_m <= NEAR_PRICE_POINT_M) {
    return "near_price_point";
  }
  return "distant_price_point";
}

export function confidenceOf(a: number, ctx: AreaContext, profile: Profile): AreaConfidence {
  const area = ctx.areas[a]!;
  const mainMinutes = minutesOrNull(ctx.minutes[0]?.[a]);
  return {
    rent: rentConfidence(area),
    landValueNearestM: area.land_value_nearest_m,
    access: area.access_confidence,
    commuteBandMinutes: mainMinutes !== null ? travelNoiseSd(ctx, a, mainMinutes) : 0,
    lateReturnNotCovered: profile.anchors.some((anchor) => anchor.lateReturn === true),
    imputed: FEATURE_KEYS.filter((_, j) => ctx.imputed[a * FEATURE_COUNT + j] === 1),
  };
}

export function rentRange(a: number, ctx: AreaContext): [number, number] {
  const rent = ctx.rent[a]!;
  const sigma = ctx.sigmaRent[a]!;
  return [
    rent * Math.exp(-sigma * P90_Z_SCORE - (sigma * sigma) / 2),
    rent * Math.exp(sigma * P90_Z_SCORE - (sigma * sigma) / 2),
  ];
}

export function commuteRange(a: number, ctx: AreaContext): [number, number] | null {
  const minutes = minutesOrNull(ctx.minutes[0]?.[a]);
  if (minutes === null) return null;
  const sd = travelNoiseSd(ctx, a, minutes);
  return [Math.max(1, minutes - P90_Z_SCORE * sd), Math.max(1, minutes + P90_Z_SCORE * sd)];
}

type CrimeCuts = { low: number; high: number };

export function crimeCuts(areas: readonly AreaFeatures[]): CrimeCuts | null {
  const rates = areas.flatMap((area) =>
    area.crime_per_1k != null && Number.isFinite(area.crime_per_1k) ? [area.crime_per_1k] : [],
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
  if (quakeRank === null && floodShare === null && crimeBand === null) return null;
  return { quakeRank, floodShare, crimeBand };
}

function cosine(sat: Float64Array, a: number, b: number): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let j = 0; j < FEATURE_COUNT; j++) {
    const x = sat[a * FEATURE_COUNT + j]!;
    const y = sat[b * FEATURE_COUNT + j]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 0;
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function similarNearby(
  a: number,
  picks: readonly number[],
  expected: Float64Array,
  ctx: AreaContext,
): string[] {
  const here = ctx.areas[a]!;
  const found: { id: string; distance: number }[] = [];
  for (let b = 0; b < ctx.areas.length; b++) {
    const unavailable = b === a || picks.includes(b) || !ctx.feasible[b];
    if (unavailable || !Number.isFinite(expected[b]!)) continue;
    if (Math.abs(expected[b]! - expected[a]!) > SIMILAR_VALUE_SHARE * ctx.scale) continue;
    const other = ctx.areas[b]!;
    const distance = haversineMeters(here.lat, here.lon, other.lat, other.lon);
    const alike = distance <= SIMILAR_RADIUS_M && cosine(ctx.sat, a, b) >= SIMILAR_COSINE;
    if (alike) found.push({ id: other.locality_id, distance });
  }
  found.sort((x, y) => x.distance - y.distance || compareIds(x.id, y.id));
  return found.slice(0, SIMILAR_MAX).map((item) => item.id);
}

function lowestBy(pool: readonly number[], measure: (a: number) => number): number | null {
  let best = -1;
  for (const a of pool) if (best < 0 || measure(a) < measure(best)) best = a;
  return best < 0 ? null : best;
}

export function paretoPicks(
  expected: Float64Array,
  pBestByArea: Float64Array,
  picks: readonly number[],
  ctx: AreaContext,
  hours: Float64Array,
  hasAnchors: boolean,
): Recommendation["pareto"] {
  const top = rankFeasible(expected, ctx.feasible).slice(0, NOISY_CANDIDATES);
  const live = top.filter((a) => pBestByArea[a]! > 0);
  const idOf = (a: number | null | undefined): string | null =>
    a == null ? null : ctx.areas[a]!.locality_id;
  return {
    cheapest: idOf(lowestBy(live, (a) => ctx.rent[a]!)),
    closest: hasAnchors ? idOf(lowestBy(live, (a) => hours[a]!)) : null,
    balanced: idOf(top.find((a) => !picks.includes(a))),
  };
}
