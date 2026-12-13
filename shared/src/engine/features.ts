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

const SIGMA_RENT_NEAR = 0.08;
const SIGMA_RENT_FAR = 0.12;
const MIN_POPULATION = 100;
const DATA_H_PERCENTILE = 0.75;
const SUPERMARKET_H = 4;
const SCALE_WITHOUT_RENT = 1;
const P90_Z_SCORE = 1.645;
const H_WITHOUT_POSITIVE_VALUES = 1;

function konbiniBeyondSupermarkets(x: number, valueOf: (key: FeatureKey) => number): number {
  return x * (1 - saturate(valueOf("supermarkets"), SUPERMARKET_H));
}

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
    derived: konbiniBeyondSupermarkets,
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
  {
    key: "station_walk",
    label: "Walk to the station",
    columns: ["nearest_station_walk_min"],
    h: 10,
    sign: "negative",
  },
];

const ACCESS_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "dining_reach",
  "connectedness",
  "station_walk",
]);

export function saturate(x: number, h: number): number {
  if (!(x > 0)) return 0;
  if (!(h > 0)) return 1;
  return 1 - Math.pow(10, -x / h);
}

export function modelledRent(
  area: AreaFeatures,
  wardMedianLandValue: number | null,
  layoutAreaSqm: number,
  params: ModelParams,
): number {
  const rentPerSqm = area.rent_per_sqm_yen;
  const managementFee = area.management_fee_yen;
  if (
    !isFiniteNumber(rentPerSqm) ||
    !isFiniteNumber(managementFee) ||
    !Number.isFinite(layoutAreaSqm)
  ) {
    return NaN;
  }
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
    rentPerSqmYen: rentPerSqm,
    managementFeeYen: managementFee,
    landMultiplier,
    layoutSqm: layoutAreaSqm,
    sizeFactor: rentSizeFactor(layoutAreaSqm),
  });
}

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

function typicalLogSpread(byWard: Readonly<Record<string, number>> | undefined): number {
  if (!byWard) return NaN;
  let typical = typicalSpreadCache.get(byWard);
  if (typical === undefined) {
    typical = median(
      Object.values(byWard)
        .filter((ratio) => isFiniteNumber(ratio) && ratio > 1)
        .map(Math.log),
    );
    typicalSpreadCache.set(byWard, typical);
  }
  return typical;
}

function commuteSigma(area: AreaFeatures, params: ModelParams): number {
  const band = area.access_confidence ? params.commuteError?.[area.access_confidence] : undefined;
  if (!band || !isFiniteNumber(band.p90AbsErrorMinutes) || !(band.p90AbsErrorMinutes > 0)) {
    return NaN;
  }
  return band.p90AbsErrorMinutes / P90_Z_SCORE;
}

export function profileLayoutSqm(profile: Profile, params: ModelParams): number | undefined {
  return profile.layout !== undefined ? params.layoutAreaSqm[profile.layout] : undefined;
}

function resolveLayoutAreaSqm(profile: Profile, params: ModelParams): number {
  const known = profileLayoutSqm(profile, params);
  if (isFiniteNumber(known)) return known;
  return median(Object.values(params.layoutAreaSqm));
}

function dataH(values: readonly number[]): number {
  const percentile = quantile(values, DATA_H_PERCENTILE);
  if (percentile > 0) return percentile;
  let smallest = Infinity;
  for (const value of values) if (value > 0 && value < smallest) smallest = value;
  return Number.isFinite(smallest) ? smallest : H_WITHOUT_POSITIVE_VALUES;
}

export type DataGap = "uninhabited" | "nullRent" | "missingAccess";

export function dataGap(area: AreaFeatures): DataGap | null {
  if (isFiniteNumber(area.population) && area.population < MIN_POPULATION) return "uninhabited";
  if (hasNoRent(area)) return "nullRent";
  if (hasNoAccess(area)) return "missingAccess";
  return null;
}

const hasNoRent = (area: AreaFeatures): boolean =>
  !isFiniteNumber(area.rent_per_sqm_yen) || !isFiniteNumber(area.management_fee_yen);

const hasNoAccess = (area: AreaFeatures): boolean =>
  !isFiniteNumber(area.line_count) ||
  !isFiniteNumber(area.reach_restaurant) ||
  !isFiniteNumber(area.nearest_station_walk_min) ||
  area.access_confidence == null;

function observedValues(
  areas: readonly AreaFeatures[],
  columns: readonly NumericColumn[],
): number[] {
  const observed: number[] = [];
  for (const area of areas) {
    const value = featureValue(area, columns);
    if (isFiniteNumber(value)) observed.push(value);
  }
  return observed;
}

function featureValues(areas: readonly AreaFeatures[]): { x: Float64Array; imputed: Uint8Array } {
  const areaCount = areas.length;
  const featureCount = featureTable.length;
  const x = new Float64Array(areaCount * featureCount);
  const imputed = new Uint8Array(areaCount * featureCount);
  featureTable.forEach((def, j) => {
    const raw = areas.map((area) => featureValue(area, def.columns));
    const fill = ACCESS_FEATURES.has(def.key) ? () => NaN : imputationFill(areas, raw);
    for (let a = 0; a < areaCount; a++) {
      const observed = raw[a];
      const filled = isFiniteNumber(observed) ? observed : fill(a);
      x[a * featureCount + j] = filled;
      if (!isFiniteNumber(observed) && isFiniteNumber(filled)) imputed[a * featureCount + j] = 1;
    }
  });
  featureTable.forEach((def, j) => {
    if (!def.derived) return;
    for (let a = 0; a < areaCount; a++) {
      const valueOf = (key: FeatureKey): number => x[a * featureCount + FEATURE_KEYS.indexOf(key)]!;
      x[a * featureCount + j] = def.derived(x[a * featureCount + j]!, valueOf);
    }
  });
  return { x, imputed };
}

function imputationFill(
  areas: readonly AreaFeatures[],
  raw: readonly (number | null)[],
): (a: number) => number {
  const byWard = new Map<string, number[]>();
  const all: number[] = [];
  raw.forEach((value, a) => {
    if (!isFiniteNumber(value)) return;
    all.push(value);
    const ward = areas[a]!.ward_code;
    const wardValues = byWard.get(ward);
    if (wardValues) wardValues.push(value);
    else byWard.set(ward, [value]);
  });
  const wardMedian = new Map<string, number>();
  for (const [ward, wardValues] of byWard) wardMedian.set(ward, median(wardValues));
  const overall = median(all);
  return (a) => wardMedian.get(areas[a]!.ward_code) ?? overall;
}

function featureValue(area: AreaFeatures, columns: readonly NumericColumn[]): number | null {
  let sum = 0;
  for (const column of columns) {
    const value = area[column];
    if (!isFiniteNumber(value)) return null;
    sum += value;
  }
  return sum;
}

function anchorVector(
  anchorTimes: AnchorTimes,
  anchorId: string,
  areaCount: number,
): Float64Array | number[] | null {
  const times = Object.prototype.hasOwnProperty.call(anchorTimes, anchorId)
    ? anchorTimes[anchorId]
    : undefined;
  return times && times.length === areaCount ? times : null;
}

export function hasTimes(anchorTimes: AnchorTimes, anchorId: string, areaCount: number): boolean {
  return anchorVector(anchorTimes, anchorId, areaCount) !== null;
}

const validMinutes = (minutes: number | undefined): number =>
  Number.isFinite(minutes) && minutes! >= 0 ? minutes! : NaN;

// An anchor without a usable vector gets an all-zero row: no travel time, nothing disconnected.
function buildMinutes(
  areaCount: number,
  profile: Profile,
  anchorTimes: AnchorTimes,
): Float64Array[] {
  return profile.anchors.map((anchor) => {
    const row = new Float64Array(areaCount);
    const times = anchorVector(anchorTimes, anchor.id, areaCount);
    if (times) for (let a = 0; a < areaCount; a++) row[a] = validMinutes(times[a]);
    return row;
  });
}

function buildSaturation(
  areas: readonly AreaFeatures[],
  profile: Profile,
): { sat: Float64Array; imputed: Uint8Array } {
  const areaCount = areas.length;
  const featureCount = FEATURE_KEYS.length;
  const { x, imputed } = featureValues(areas);
  const sat = new Float64Array(areaCount * featureCount);
  featureTable.forEach((def, j) => {
    const baseH = def.h ?? dataH(observedValues(areas, def.columns));
    const multiplier = profile.enoughMultipliers?.[def.key];
    const h = baseH * (isFiniteNumber(multiplier) && multiplier > 0 ? multiplier : 1);
    for (let a = 0; a < areaCount; a++) {
      const value = x[a * featureCount + j]!;
      sat[a * featureCount + j] = isFiniteNumber(value) ? saturate(value, h) : 0;
    }
  });
  return { sat, imputed };
}

type LimitInputs = Pick<AreaContext, "rent" | "sigmaRent" | "minutes" | "commuteSigma">;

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
      excluded.nullRent++;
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

function chooseScale(
  profile: Profile,
  reachableRents: readonly number[],
  rent: Float64Array,
): number {
  const preferred = profile.budget ? profile.budget.value : median(reachableRents);
  if (preferred > 0) return preferred;
  const anyRent = median(Array.from(rent));
  return anyRent > 0 ? anyRent : SCALE_WITHOUT_RENT;
}

export function buildAreaContext(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  profile: Profile,
  anchorTimes: AnchorTimes,
): AreaContext {
  const areaCount = areas.length;
  const index = new Map(areas.map((area, i) => [area.locality_id, i]));

  const wardMedians = wardMedianLandValues(areas);
  const layoutSqm = resolveLayoutAreaSqm(profile, params);
  const rent = new Float64Array(areaCount);
  const sigmaRent = new Float64Array(areaCount);
  const travelSigma = new Float64Array(areaCount);
  for (let a = 0; a < areaCount; a++) {
    const area = areas[a]!;
    rent[a] = modelledRent(area, wardMedians.get(area.ward_code) ?? null, layoutSqm, params);
    sigmaRent[a] = rentSigma(area, params);
    travelSigma[a] = commuteSigma(area, params);
  }

  const minutes = buildMinutes(areaCount, profile, anchorTimes);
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
