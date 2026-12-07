import type { Confidence } from "../config/scoring.js";
import { isFiniteNumber, median } from "./stats.js";
import {
  HIGH_ESTIMATE_FACTOR,
  LAND_PRICE_MULTIPLIER_EXPONENT,
  LAND_PRICE_MULTIPLIER_MAX,
  LAND_PRICE_MULTIPLIER_MIN,
  LAYOUT_IDS,
  LAYOUTS,
  LOW_ESTIMATE_FACTOR,
  MIN_LAND_PRICE_POINTS,
  RENT_LABEL,
  RENT_STAT_OLD_MIN_AGE_YEARS,
  RENT_STAT_RECENT_MAX_AGE_YEARS,
  lowerConfidence,
} from "../config/scoring.js";

export type LayoutId = (typeof LAYOUT_IDS)[number];

export interface LandPriceMultiplierInput {
  readonly catchmentMedianLandPrice: number | null;

  readonly wardMedianLandPrice: number | null;

  readonly pointCount: number;
}

export interface LandPriceMultiplierResult {
  readonly multiplier: number;
  readonly usedFallback: boolean;
}

export function computeLandPriceMultiplier(
  input: LandPriceMultiplierInput,
): LandPriceMultiplierResult {
  const { catchmentMedianLandPrice, wardMedianLandPrice, pointCount } = input;

  const hasUsableMedians =
    catchmentMedianLandPrice != null &&
    wardMedianLandPrice != null &&
    catchmentMedianLandPrice > 0 &&
    wardMedianLandPrice > 0;

  if (pointCount < MIN_LAND_PRICE_POINTS || !hasUsableMedians) {
    return { multiplier: 1.0, usedFallback: true };
  }

  const ratio = catchmentMedianLandPrice / wardMedianLandPrice;
  const multiplier = clampMultiplier(ratio, LAND_PRICE_MULTIPLIER_EXPONENT, DEFAULT_CLAMP);

  return { multiplier, usedFallback: false };
}

const DEFAULT_CLAMP: readonly [number, number] = [
  LAND_PRICE_MULTIPLIER_MIN,
  LAND_PRICE_MULTIPLIER_MAX,
];

function clampMultiplier(ratio: number, exponent: number, [lo, hi]: readonly [number, number]) {
  return Math.min(hi, Math.max(lo, ratio ** exponent));
}

/** Within this distance of the nearest land price point the land multiplier is kept whole. */
export const NEAR_PRICE_POINT_M = 300;
/** The land multiplier shrinks linearly to 1 between NEAR_PRICE_POINT_M and this distance to the nearest price point. */
export const LAND_SHRINK_FAR_M = 1500;

/**
 * How much of the land multiplier to keep. 1 within NEAR_PRICE_POINT_M,
 * linear to 0 at LAND_SHRINK_FAR_M: a point that far away says little about
 * this locality's land. Unknown distance keeps nothing.
 */
export function landShrink(nearestM: number | null): number {
  if (!isFiniteNumber(nearestM)) return 0;
  if (nearestM <= NEAR_PRICE_POINT_M) return 1;
  return Math.max(0, (LAND_SHRINK_FAR_M - nearestM) / (LAND_SHRINK_FAR_M - NEAR_PRICE_POINT_M));
}

export interface LocalLandMultiplierInput {
  /** The locality's IDW land value, yen per m2. */
  readonly landValueYenPerSqm: number | null;
  readonly wardMedianLandValue: number | null;
  /** Distance to the nearest land price point, metres. */
  readonly landValueNearestM: number | null;
  readonly usedFallback: boolean | null;
}

export interface LandMultiplierParams {
  readonly rentElasticity: number;
  readonly rentClamp?: readonly [number, number];
}

/**
 * m = clip((L / wardMedian)^eps, clamp), shrunk toward 1 by the distance to the
 * nearest price point and 1 when the land value is a fallback. Null land
 * value or ward median: m = 1. The one multiplier for /find and the engine.
 */
export function localLandMultiplier(
  input: LocalLandMultiplierInput,
  params: LandMultiplierParams,
): number {
  const { landValueYenPerSqm: land, wardMedianLandValue: wardMedian } = input;
  if (input.usedFallback) return 1;
  if (!(isFiniteNumber(land) && land > 0 && isFiniteNumber(wardMedian) && wardMedian > 0)) return 1;
  const m = clampMultiplier(
    land / wardMedian,
    params.rentElasticity,
    params.rentClamp ?? DEFAULT_CLAMP,
  );
  return 1 + (m - 1) * landShrink(input.landValueNearestM);
}

/**
 * Asking rent per m2 of each layout relative to the ward's survey rent per m2
 * after the ward market factor, fitted on listing averages (data/rent-reference.csv,
 * 23 wards x 7 layouts, LIFULL HOME'S 家賃相場, 2026-12-05) with
 * `pnpm tsx scripts/src/rent-reference/evaluate.ts` (the "all wards" line).
 * Geometric mean over layouts is 1, so the level sits in the ward factors.
 *
 * This replaces the survey's size curve (rent per tatami by 居住室 size class),
 * which gave 0.86 at 1K and 0.56 at 2LDK. That curve compares different
 * dwellings (big old flats in outer areas against small central ones) and was
 * read with the layout's whole floor area where the survey classes count
 * habitable rooms only (about 0.63 of the floor area), so it overstated the
 * class for big layouts. Held-out wards: median error 2.8% with these factors
 * against 9.0% for the survey curve with a habitable-room ratio of 0.63.
 */
export const LAYOUT_RENT_FACTOR: Readonly<Record<LayoutId, number>> = {
  "1R": 1.084,
  "1K": 1.015,
  "1DK": 1.017,
  "1LDK": 1.057,
  "2K_2DK": 0.841,
  "2LDK": 1.017,
  "3LDK": 0.988,
};

/**
 * The layout's size factor for a floor area. The engine and /find pass a layout
 * midpoint; the engine falls back to the median layout size when the profile has
 * none, which takes the layout whose midpoint is nearest in log terms.
 */
export function rentSizeFactor(layoutAreaSqm: number): number {
  let best: LayoutId = "1LDK";
  let bestDistance = Infinity;
  for (const id of LAYOUT_IDS) {
    const distance = Math.abs(Math.log(layoutAreaSqm / LAYOUTS[id].midSqm));
    if (distance < bestDistance) {
      best = id;
      bestDistance = distance;
    }
  }
  return LAYOUT_RENT_FACTOR[best];
}

/** Median land value per ward over the localities that have one. */
export function wardMedianLandValues(
  areas: readonly {
    readonly ward_code: string;
    readonly land_value_yen_per_sqm: number | null;
  }[],
): Map<string, number> {
  const valuesByWard = new Map<string, number[]>();
  for (const area of areas) {
    if (!isFiniteNumber(area.land_value_yen_per_sqm)) continue;
    const values = valuesByWard.get(area.ward_code) ?? [];
    values.push(area.land_value_yen_per_sqm);
    valuesByWard.set(area.ward_code, values);
  }
  const medians = new Map<string, number>();
  for (const [ward, values] of valuesByWard) medians.set(ward, median(values));
  return medians;
}

export interface ModelledRentInput {
  readonly rentPerSqmYen: number;
  readonly managementFeeYen: number;
  readonly landMultiplier: number;
  readonly layoutSqm: number;

  /** Rent-per-m2 factor for the layout's size (rentSizeFactor). */
  readonly sizeFactor: number;
}

/** The one rent formula, shared by /find (estimateRent) and the agent engine (modelledRent). */
export function modelledRentYen(input: ModelledRentInput): number {
  const { rentPerSqmYen, managementFeeYen, landMultiplier, layoutSqm, sizeFactor } = input;
  return rentPerSqmYen * landMultiplier * sizeFactor * layoutSqm + managementFeeYen;
}

export interface RentEstimateInput {
  readonly layout: LayoutId;
  readonly wardRentPerSqmYen: number;
  readonly managementFeeYen: number;

  readonly landPriceMultiplier: number;

  readonly landPricePointCount: number;

  readonly landPriceUsedFallback: boolean;
  readonly source: string;
  readonly sourcePeriod: string;
  readonly baseConfidence: Confidence;

  readonly currentYear: number;

  /** Rent-per-m2 factor for the layout's size, applied to the low, median and high ends; defaults to 1. */
  readonly sizeFactor?: number;
}

export interface RentEstimateResult {
  readonly lowYen: number;
  readonly medianYen: number;
  readonly highYen: number;
  readonly layout: LayoutId;
  readonly assumedSizeSqmMin: number;
  readonly assumedSizeSqmMax: number;
  readonly assumedSizeSqmMid: number;
  readonly managementFeeYen: number;
  readonly wardRentPerSqmYen: number;
  readonly landPriceMultiplier: number;
  readonly landPricePointCount: number;
  readonly source: string;
  readonly sourcePeriod: string;
  readonly confidence: Confidence;
  readonly label: typeof RENT_LABEL;
}

export function estimateRent(input: RentEstimateInput): RentEstimateResult {
  const {
    layout,
    wardRentPerSqmYen,
    managementFeeYen,
    landPriceMultiplier,
    landPricePointCount,
    landPriceUsedFallback,
    source,
    sourcePeriod,
    baseConfidence,
    currentYear,
    sizeFactor = 1,
  } = input;

  const layoutDef = LAYOUTS[layout];

  const rentAt = (layoutSqm: number) =>
    Math.round(
      modelledRentYen({
        rentPerSqmYen: wardRentPerSqmYen,
        managementFeeYen,
        landMultiplier: landPriceMultiplier,
        layoutSqm,
        sizeFactor,
      }),
    );
  const lowYen = rentAt(layoutDef.minSqm * LOW_ESTIMATE_FACTOR);
  const medianYen = rentAt(layoutDef.midSqm);
  const highYen = rentAt(layoutDef.maxSqm * HIGH_ESTIMATE_FACTOR);

  if (!(lowYen <= medianYen && medianYen <= highYen)) {
    throw new Error(
      `estimateRent: invariant lowYen <= medianYen <= highYen violated ` +
        `(lowYen=${lowYen}, medianYen=${medianYen}, highYen=${highYen}) for layout "${layout}". ` +
        `Check wardRentPerSqmYen, managementFeeYen, and landPriceMultiplier inputs.`,
    );
  }

  let confidence: Confidence = baseConfidence;

  if (landPriceUsedFallback) {
    confidence = lowerConfidence(confidence);
  }

  const sourceAgeYears = currentYear - extractYear(sourcePeriod);
  if (sourceAgeYears > RENT_STAT_RECENT_MAX_AGE_YEARS) {
    confidence = lowerConfidence(confidence);
  }

  return {
    lowYen,
    medianYen,
    highYen,
    layout,
    assumedSizeSqmMin: layoutDef.minSqm,
    assumedSizeSqmMax: layoutDef.maxSqm,
    assumedSizeSqmMid: layoutDef.midSqm,
    managementFeeYen,
    wardRentPerSqmYen,
    landPriceMultiplier,
    landPricePointCount,
    source,
    sourcePeriod,
    confidence,
    label: RENT_LABEL,
  };
}

export function rentStatBaseConfidence(
  source: string,
  period: string,
  currentYear: number,
): Confidence {
  if (source === "reins") {
    return "high";
  }

  const age = currentYear - extractYear(period);
  return age > RENT_STAT_OLD_MIN_AGE_YEARS ? "low" : "medium";
}

export interface RentStatRow {
  readonly source: string;
  readonly period: string;
  readonly rent_per_sqm_yen: number;
  readonly management_fee_yen: number;
}

export interface PickRentStatResult<T extends RentStatRow> {
  readonly stat: T;
  readonly baseConfidence: Confidence;
}

export function pickRentStat<T extends RentStatRow>(
  stats: readonly T[],
  { currentYear }: { readonly currentYear: number },
): PickRentStatResult<T> {
  const reinsRows = stats.filter((row) => row.source === "reins");
  const newestReins = mostRecentByPeriod(reinsRows);
  if (newestReins) {
    const age = currentYear - extractYear(newestReins.period);
    if (age <= RENT_STAT_RECENT_MAX_AGE_YEARS) {
      return {
        stat: newestReins,
        baseConfidence: rentStatBaseConfidence(newestReins.source, newestReins.period, currentYear),
      };
    }
  }

  const estatRows = stats.filter((row) => row.source === "estat");
  const newestEstat = mostRecentByPeriod(estatRows);
  if (newestEstat) {
    const baseConfidence = rentStatBaseConfidence(
      newestEstat.source,
      newestEstat.period,
      currentYear,
    );
    return { stat: newestEstat, baseConfidence };
  }

  throw new Error(
    "pickRentStat: no eligible 'estat' row and no recent 'reins' row among the given rent stats.",
  );
}

function mostRecentByPeriod<T extends RentStatRow>(rows: readonly T[]): T | undefined {
  return rows.reduce<T | undefined>((best, row) => {
    if (!best || row.period > best.period) return row;
    return best;
  }, undefined);
}

function extractYear(period: string): number {
  const match = /^(\d{4})/.exec(period);
  if (!match) {
    throw new Error(`rent stat period "${period}" does not start with a 4-digit year`);
  }
  return Number(match[1]);
}
