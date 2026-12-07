// Area-side inputs of the engine: the feature table, saturation, modelled rent
// and the per-profile AreaContext (docs/plans/engine-spec.md, "The value of an
// area, in yen"). Pure: no DB, no model, no randomness.
import {
  NEAR_PRICE_POINT_M,
  localLandMultiplier,
  modelledRentYen,
  rentSizeFactor,
  wardMedianLandValues,
} from "../domain/rent.js";
import { isFiniteNumber, median, quantile } from "../domain/stats.js";
import { firmFailure } from "./firm-limits.js";
import {
  FEATURE_KEYS,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type ExcludedSummary,
  type FeatureDef,
  type FeatureKey,
  type ModelParams,
  type NumericColumn,
  type Profile,
} from "./types.js";

/** Fallback sigma_R, for wards without survey rent bands: near a price point, and otherwise (also for a null land value). */
const SIGMA_RENT_NEAR = 0.08;
const SIGMA_RENT_FAR = 0.12;
/** Fewer residents than this: offices, parks or port land, never recommended. */
const MIN_POPULATION = 100;
/** Percentile of x across areas that counts as "enough" for a feature with h = null (dining_reach, late_night). */
const DATA_H_PERCENTILE = 0.75;
const SUPERMARKET_H = 4;

/** The fourteen features, in FEATURE_KEYS order. h = null is derived from data in buildAreaContext. */
export const featureTable: readonly FeatureDef[] = [
  {
    key: "supermarkets",
    label: "Supermarkets",
    columns: ["supermarket_count"],
    h: SUPERMARKET_H,
    sign: "positive",
  },
  {
    key: "dining",
    label: "Restaurants and cafes",
    columns: ["restaurant_count", "cafe_count"],
    h: 40,
    sign: "positive",
  },
  {
    key: "konbini",
    label: "Konbini",
    columns: ["convenience_count"],
    h: 10,
    sign: "positive",
    // Konbini beyond supermarket cover, so the two do not count the same everyday shopping twice.
    derived: (x, valueOf) => x * (1 - saturate(valueOf("supermarkets"), SUPERMARKET_H)),
  },
  {
    key: "cuisine_variety",
    label: "Cuisine variety",
    columns: ["cuisine_variety_count"],
    h: 12,
    sign: "positive",
  },
  {
    key: "late_night",
    label: "Late-night food",
    columns: ["late_night_count"],
    h: null,
    sign: "positive",
  },
  { key: "health", label: "Everyday health", columns: ["health_count"], h: 8, sign: "positive" },
  {
    key: "green_space",
    label: "Green space",
    columns: ["green_space_share"],
    h: 0.15,
    sign: "positive",
  },
  {
    key: "residential_calm",
    label: "Residential calm",
    columns: ["residential_zoning_share"],
    h: 0.6,
    sign: "positive",
  },
  {
    key: "road_rail_exposure",
    label: "Road and rail exposure",
    columns: ["road_rail_exposure_share"],
    h: 0.5,
    sign: "negative",
  },
  { key: "bars", label: "Bars nearby", columns: ["bar_count"], h: 6, sign: "either" },
  {
    key: "dining_reach",
    label: "Dining a short ride away",
    columns: ["reach_restaurant"],
    h: null,
    sign: "positive",
  },
  { key: "connectedness", label: "Connectedness", columns: ["line_count"], h: 3, sign: "positive" },
  { key: "safety", label: "Safety", columns: ["safety_score"], h: 0.8, sign: "positive" },
  // Everyday trips start with this walk; anchor times are door to door already, so the commute is not counted twice.
  {
    key: "station_walk",
    label: "Walk to the station",
    columns: ["nearest_station_walk_min"],
    h: 10,
    sign: "negative",
  },
];

/** Features whose columns are access values: null excludes the area. Every other feature is imputed. */
const ACCESS_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "dining_reach",
  "connectedness",
  "station_walk",
]);

/** s(x) = 1 - 10^(-x / h), so s(h) = 0.9. A non-positive h gives a step at zero. */
export function saturate(x: number, h: number): number {
  if (!(x > 0)) return 0;
  if (!(h > 0)) return 1;
  return 1 - Math.pow(10, -x / h);
}

/**
 * Modelled monthly rent: rent per m2 of the ward, scaled by the land-value
 * multiplier, the layout's size curve and its area, plus the management fee.
 * NaN when rent or fee is null.
 */
export function modelledRent(
  area: AreaFeatures,
  wardMedianLandValue: number | null,
  layoutAreaSqm: number,
  params: ModelParams,
): number {
  const r = area.rent_per_sqm_yen;
  const f = area.management_fee_yen;
  if (!isFiniteNumber(r) || !isFiniteNumber(f) || !Number.isFinite(layoutAreaSqm)) return NaN;
  const landMultiplier = localLandMultiplier(
    {
      landValueYenPerSqm: area.land_value_yen_per_sqm,
      wardMedianLandValue,
      landValueNearestM: area.land_value_nearest_m,
      usedFallback: area.land_price_used_fallback,
    },
    params,
  );
  return modelledRentYen({
    rentPerSqmYen: r,
    managementFeeYen: f,
    landMultiplier,
    layoutSqm: layoutAreaSqm,
    sizeFactor: rentSizeFactor(layoutAreaSqm),
  });
}

/**
 * sigma_R: the distance-based base, scaled by how wide the ward's survey rent
 * spread is relative to the typical ward. The raw interquartile ratio is not
 * used directly: it mixes unit sizes (which the size curve already models), so
 * ln(ratio)/1.349 would give sigma near 0.5 and flatten every pBest.
 */
function rentSigma(area: AreaFeatures, params: ModelParams): number {
  const near =
    isFiniteNumber(area.land_value_yen_per_sqm) &&
    isFiniteNumber(area.land_value_nearest_m) &&
    area.land_value_nearest_m <= NEAR_PRICE_POINT_M;
  const base = near ? SIGMA_RENT_NEAR : SIGMA_RENT_FAR;
  const spread = params.rentSpreadByWard?.[area.ward_code];
  const typical = typicalLogSpread(params.rentSpreadByWard);
  if (!isFiniteNumber(spread) || spread <= 1 || !(typical > 0)) return base;
  return base * (Math.log(spread) / typical);
}

const typicalSpreadCache = new WeakMap<object, number>();

/** Median ln(interquartile ratio) across wards; NaN when there are none. */
function typicalLogSpread(byWard: Readonly<Record<string, number>> | undefined): number {
  if (!byWard) return NaN;
  let typical = typicalSpreadCache.get(byWard);
  if (typical === undefined) {
    typical = median(
      Object.values(byWard)
        .filter((r) => isFiniteNumber(r) && r > 1)
        .map(Math.log),
    );
    typicalSpreadCache.set(byWard, typical);
  }
  return typical;
}

/** Calibrated commute sd in minutes for the area's access confidence: p90 absolute error / 1.645; NaN when uncalibrated. */
function commuteSigma(area: AreaFeatures, params: ModelParams): number {
  const band = area.access_confidence ? params.commuteError?.[area.access_confidence] : undefined;
  return band && isFiniteNumber(band.p90AbsErrorMinutes) && band.p90AbsErrorMinutes > 0
    ? band.p90AbsErrorMinutes / 1.645
    : NaN;
}

/** Mid size in m2 of the profile's layout; undefined when none is chosen. */
export function profileLayoutSqm(profile: Profile, params: ModelParams): number | undefined {
  return profile.layout !== undefined ? params.layoutAreaSqm[profile.layout] : undefined;
}

/**
 * Layout size used for rent. A missing or unknown layout takes the median of
 * the configured sizes, so a scale exists before the layout is known (the
 * engine reports 'layout' as missing in that case).
 */
function resolveLayoutAreaSqm(profile: Profile, params: ModelParams): number {
  const known = profileLayoutSqm(profile, params);
  if (isFiniteNumber(known)) return known;
  return median(Object.values(params.layoutAreaSqm));
}

/** h from data: the DATA_H_PERCENTILE of the known values, floored at the smallest positive one. */
function dataH(values: readonly number[]): number {
  const p = quantile(values, DATA_H_PERCENTILE);
  if (p > 0) return p;
  let smallest = Infinity;
  for (const v of values) if (v > 0 && v < smallest) smallest = v;
  return Number.isFinite(smallest) ? smallest : 1; // no positive value anywhere: every s is 0 regardless of h
}

export type DataGap = "uninhabited" | "nullRent" | "missingAccess";

/**
 * The first reason an area cannot be scored, or null when its inputs are
 * complete. Uninhabited: population below MIN_POPULATION (unknown population is
 * not excluded). Access values: line_count, reach_restaurant,
 * nearest_station_walk_min and access_confidence. Null lifestyle columns are
 * imputed, not a gap.
 */
export function dataGap(area: AreaFeatures): DataGap | null {
  if (isFiniteNumber(area.population) && area.population < MIN_POPULATION) return "uninhabited";
  if (!isFiniteNumber(area.rent_per_sqm_yen) || !isFiniteNumber(area.management_fee_yen))
    return "nullRent";
  if (
    !isFiniteNumber(area.line_count) ||
    !isFiniteNumber(area.reach_restaurant) ||
    !isFiniteNumber(area.nearest_station_walk_min) ||
    area.access_confidence == null
  ) {
    return "missingAccess";
  }
  return null;
}

/** The known (not imputed) values of a feature, for its data-derived h. */
function observedValues(
  areas: readonly AreaFeatures[],
  columns: readonly NumericColumn[],
): number[] {
  const out: number[] = [];
  for (const area of areas) {
    const v = featureValue(area, columns);
    if (isFiniteNumber(v)) out.push(v);
  }
  return out;
}

/**
 * x per area and feature, row-major like sat, with missing lifestyle values
 * filled by the ward median (else the median over all areas) and flagged in
 * `imputed`; derived features applied after the fill. Access features stay NaN
 * where null (those areas are excluded).
 */
function featureValues(areas: readonly AreaFeatures[]): { x: Float64Array; imputed: Uint8Array } {
  const n = areas.length;
  const nF = featureTable.length;
  const x = new Float64Array(n * nF);
  const imputed = new Uint8Array(n * nF);
  featureTable.forEach((def, j) => {
    const raw = areas.map((area) => featureValue(area, def.columns));
    const fill = ACCESS_FEATURES.has(def.key) ? null : imputationFill(areas, raw);
    const imputedValue = (a: number) => (fill ? fill(a) : NaN);
    for (let a = 0; a < n; a++) {
      const v = raw[a];
      const filled = isFiniteNumber(v) ? v : imputedValue(a);
      x[a * nF + j] = filled;
      // No known value anywhere leaves NaN (s = 0 for every area): nothing was imputed.
      if (!isFiniteNumber(v) && isFiniteNumber(filled)) imputed[a * nF + j] = 1;
    }
  });
  featureTable.forEach((def, j) => {
    if (!def.derived) return;
    for (let a = 0; a < n; a++) {
      const valueOf = (key: FeatureKey): number => x[a * nF + FEATURE_KEYS.indexOf(key)]!;
      x[a * nF + j] = def.derived(x[a * nF + j]!, valueOf);
    }
  });
  return { x, imputed };
}

/** Fill for area a: the median of the known values in its ward, else over all areas (NaN when none is known). */
function imputationFill(
  areas: readonly AreaFeatures[],
  raw: readonly (number | null)[],
): (a: number) => number {
  const byWard = new Map<string, number[]>();
  const all: number[] = [];
  raw.forEach((v, a) => {
    if (!isFiniteNumber(v)) return;
    all.push(v);
    const ward = areas[a]!.ward_code;
    const list = byWard.get(ward);
    if (list) list.push(v);
    else byWard.set(ward, [v]);
  });
  const wardMedian = new Map<string, number>();
  for (const [ward, list] of byWard) wardMedian.set(ward, median(list));
  const overall = median(all);
  return (a) => wardMedian.get(areas[a]!.ward_code) ?? overall;
}

/** Feature value x for one area: the sum of its columns, or null when any is null. */
function featureValue(area: AreaFeatures, columns: readonly NumericColumn[]): number | null {
  let x = 0;
  for (const col of columns) {
    const v = area[col];
    if (!isFiniteNumber(v)) return null;
    x += v;
  }
  return x;
}

function anchorVector(
  anchorTimes: AnchorTimes,
  anchorId: string,
  n: number,
): Float64Array | number[] | null {
  const v = Object.prototype.hasOwnProperty.call(anchorTimes, anchorId)
    ? anchorTimes[anchorId]
    : undefined;
  return v && v.length === n ? v : null;
}

/** Whether anchorTimes holds a vector of one time per area for the anchor. */
export function hasTimes(anchorTimes: AnchorTimes, anchorId: string, n: number): boolean {
  return anchorVector(anchorTimes, anchorId, n) !== null;
}

/** One row of one-way minutes per profile anchor; an anchor without a vector of the right length gets zeros. */
function buildMinutes(n: number, profile: Profile, anchorTimes: AnchorTimes): Float64Array[] {
  return profile.anchors.map((anchor) => {
    const row = new Float64Array(n);
    const v = anchorVector(anchorTimes, anchor.id, n);
    if (v) for (let a = 0; a < n; a++) row[a] = Number.isFinite(v[a]) && v[a]! >= 0 ? v[a]! : NaN;
    return row;
  });
}

function buildSaturation(
  areas: readonly AreaFeatures[],
  profile: Profile,
): { sat: Float64Array; imputed: Uint8Array } {
  const n = areas.length;
  const nF = FEATURE_KEYS.length;
  const { x, imputed } = featureValues(areas);
  const sat = new Float64Array(n * nF);
  featureTable.forEach((def, j) => {
    const base = def.h ?? dataH(observedValues(areas, def.columns));
    const mult = profile.enoughMultipliers?.[def.key];
    const h = base * (isFiniteNumber(mult) && mult > 0 ? mult : 1);
    for (let a = 0; a < n; a++) {
      const v = x[a * nF + j]!;
      sat[a * nF + j] = isFiniteNumber(v) ? saturate(v, h) : 0;
    }
  });
  return { sat, imputed };
}

type LimitInputs = Pick<AreaContext, "rent" | "sigmaRent" | "minutes" | "commuteSigma">;

/** Which areas pass every firm limit, how many fall out for which reason, and the rents of the reachable ones. */
function classifyAreas(areas: readonly AreaFeatures[], profile: Profile, inputs: LimitInputs) {
  const { rent, minutes } = inputs;
  const excluded: ExcludedSummary = {
    uninhabited: 0,
    nullRent: 0,
    nullLifestyle: 0,
    missingAccess: 0,
    disconnected: 0,
    overBudgetFirm: 0,
    overCommuteCapFirm: 0,
  };
  const feasible = new Uint8Array(areas.length);
  const reachableRents: number[] = [];
  for (let a = 0; a < areas.length; a++) {
    const gap = dataGap(areas[a]!);
    if (gap !== null) {
      excluded[gap]++;
      continue;
    }
    if (!Number.isFinite(rent[a])) {
      excluded.nullRent++; // no usable layout size
      continue;
    }
    if (minutes.some((row) => !Number.isFinite(row[a]))) {
      excluded.disconnected++;
      continue;
    }
    reachableRents.push(rent[a]!);
    const failure = firmFailure(inputs, profile, a);
    if (failure !== null) {
      excluded[failure]++;
      continue;
    }
    feasible[a] = 1;
  }
  return { feasible, excluded, reachableRents };
}

/**
 * The one scale of yen parameters: the budget if stated, else the median
 * modelled rent of the reachable areas (complete inputs, finite minutes to
 * every anchor), else of any area with a rent. 1 when no area has a rent: that
 * keeps divisions finite and nothing is feasible.
 */
function chooseScale(
  profile: Profile,
  reachableRents: readonly number[],
  rent: Float64Array,
): number {
  const preferred = profile.budget ? profile.budget.value : median(reachableRents);
  if (preferred > 0) return preferred;
  const anyRent = median(Array.from(rent));
  return anyRent > 0 ? anyRent : 1;
}

/**
 * Everything the engine reads about the areas for one profile.
 *
 * - Firm limits are probabilistic: an area is kept when P(rent <= budget) and
 *   P(minutes <= cap) for each capped anchor are at least FIRM_LIMIT_CONFIDENCE,
 *   under the same noise the noisy utilities draw.
 * - sat is 0 (never NaN) where an access column is null; such areas are
 *   infeasible. Every other null is imputed.
 * - minutes[m] keeps profile.anchors order. An anchor with no vector of the
 *   right length in anchorTimes is ignored: its row is all zeros, so it adds no
 *   travel time and disconnects nothing. The engine reports it as 'no_times';
 *   callers should drop such anchors from the profile before calling.
 */
export function buildAreaContext(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  profile: Profile,
  anchorTimes: AnchorTimes,
): AreaContext {
  const n = areas.length;
  const index = new Map<string, number>();
  areas.forEach((a, i) => index.set(a.locality_id, i));

  const wardMedians = wardMedianLandValues(areas);
  const layoutSqm = resolveLayoutAreaSqm(profile, params);
  const rent = new Float64Array(n);
  const sigmaRent = new Float64Array(n);
  const travelSigma = new Float64Array(n);
  for (let a = 0; a < n; a++) {
    const area = areas[a]!;
    rent[a] = modelledRent(area, wardMedians.get(area.ward_code) ?? null, layoutSqm, params);
    sigmaRent[a] = rentSigma(area, params);
    travelSigma[a] = commuteSigma(area, params);
  }

  const minutes = buildMinutes(n, profile, anchorTimes);
  const { sat, imputed } = buildSaturation(areas, profile);
  const { feasible, excluded, reachableRents } = classifyAreas(areas, profile, {
    rent,
    sigmaRent,
    minutes,
    commuteSigma: travelSigma,
  });

  return {
    areas,
    index,
    rent,
    minutes,
    sat,
    sigmaRent,
    commuteSigma: travelSigma,
    betaShare: params.betaShare,
    tauShare: params.tauShare,
    rentWardCorrelation: params.rentWardCorrelation,
    travelAnchorCorrelation: params.travelAnchorCorrelation,
    feasible,
    imputed,
    excluded,
    scale: chooseScale(profile, reachableRents, rent),
  };
}
