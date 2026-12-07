import {
  NEAR_PRICE_POINT_M,
  localLandMultiplier,
  modelledRentYen,
  rentSizeFactor,
  wardMedianLandValues,
} from "../domain/rent.js";
import { isFiniteNumber, median, quantile } from "../domain/stats.js";
import {
  FEATURE_KEYS,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type BuildAreaContext,
  type ExcludedSummary,
  type FeatureKey,
  type FeatureTable,
  type Limit,
  type ModelledRent,
  type ModelParams,
  type MonthlyHours,
  type NumericColumn,
  type Profile,
  type Saturate,
} from "./types.js";

export const SIGMA_RENT_NEAR = 0.08;
export const SIGMA_RENT_FAR = 0.12;
export const TRAVEL_NOISE_SHARE = 0.15;
export const TRAVEL_NOISE_MIN_MINUTES = 3;
export const FIRM_LIMIT_CONFIDENCE = 0.8;
/** Fewer residents than this: offices, parks or port land, never recommended. */
export const MIN_POPULATION = 100;
export const DATA_H_PERCENTILE = 0.75;
const SUPERMARKET_H = 4;

/** late_night is data-derived because late_night_count is an estimate whose scale (median about 35) follows the opening-hours coverage. */
export const featureTable: FeatureTable = [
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

const ACCESS_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "dining_reach",
  "connectedness",
  "station_walk",
]);

/** s(x) = 1 - 10^(-x / h), so s(h) = 0.9; a non-positive h gives a step at zero. */
export const saturate: Saturate = (x, h) => {
  if (!(x > 0)) return 0;
  if (!(h > 0)) return 1;
  return 1 - Math.pow(10, -x / h);
};

/** m is shrunk toward 1 by the distance to the nearest price point (landShrink), and is 1 when the land value is a fallback. */
export const modelledRent: ModelledRent = (area, wardMedianLandValue, layoutAreaSqm, params) => {
  const r = area.rent_per_sqm_yen;
  const f = area.management_fee_yen;
  if (!isFiniteNumber(r) || !isFiniteNumber(f) || !Number.isFinite(layoutAreaSqm)) return NaN;
  const m = localLandMultiplier(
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
    landMultiplier: m,
    layoutSqm: layoutAreaSqm,
    sizeFactor: rentSizeFactor(layoutAreaSqm),
  });
};

/** The raw interquartile ratio would mix unit sizes (which the size curve already models) and give sigma near 0.5, flattening every pBest. */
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
        .filter((r) => isFiniteNumber(r) && r > 1)
        .map(Math.log),
    );
    typicalSpreadCache.set(byWard, typical);
  }
  return typical;
}

function commuteSigma(area: AreaFeatures, params: ModelParams): number {
  const band = area.access_confidence ? params.commuteError?.[area.access_confidence] : undefined;
  if (!band || !isFiniteNumber(band.p90AbsErrorMinutes) || band.p90AbsErrorMinutes <= 0) return NaN;
  return band.p90AbsErrorMinutes / 1.645;
}

export function travelNoiseSd(
  ctx: Pick<AreaContext, "commuteSigma">,
  a: number,
  minutes: number,
): number {
  const calibrated = ctx.commuteSigma[a]!;
  if (Number.isFinite(calibrated)) return calibrated;
  return Math.max(TRAVEL_NOISE_MIN_MINUTES, TRAVEL_NOISE_SHARE * minutes);
}

export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export const FIRM_LIMIT_Z = 0.8416212335729143;

export function pRentWithin(rent: number, budget: number, sigma: number): number {
  if (!(sigma > 0)) return rent <= budget ? 1 : 0;
  return normalCdf((Math.log(budget / rent) + (sigma * sigma) / 2) / sigma);
}

export function pMinutesWithin(minutes: number, cap: number, sd: number): number {
  if (!(sd > 0)) return minutes <= cap ? 1 : 0;
  return normalCdf((cap - minutes) / sd);
}

export function firmBudgetMet(rent: number, budget: number, sigma: number): boolean {
  return pRentWithin(rent, budget, sigma) >= FIRM_LIMIT_CONFIDENCE;
}

export function firmCapMet(minutes: number, cap: number, sd: number): boolean {
  return pMinutesWithin(minutes, cap, sd) >= FIRM_LIMIT_CONFIDENCE;
}

export const monthlyHours: MonthlyHours = (oneWayMinutes, tripsPerWeek) =>
  (52 / 12) * tripsPerWeek * ((2 * oneWayMinutes) / 60);

export function profileLayoutSqm(profile: Profile, params: ModelParams): number | undefined {
  if (profile.layout === undefined) return undefined;
  return params.layoutAreaSqm[profile.layout];
}

export function resolveLayoutAreaSqm(profile: Profile, params: ModelParams): number {
  const known = profileLayoutSqm(profile, params);
  if (isFiniteNumber(known)) return known;
  return median(Object.values(params.layoutAreaSqm));
}

export function diningReachH(areas: readonly AreaFeatures[]): number {
  const values: number[] = [];
  for (const a of areas) if (isFiniteNumber(a.reach_restaurant)) values.push(a.reach_restaurant);
  return dataH(values);
}

export function dataH(values: readonly number[]): number {
  const p = quantile(values, DATA_H_PERCENTILE);
  if (p > 0) return p;
  let smallest = Infinity;
  for (const v of values) if (v > 0 && v < smallest) smallest = v;
  return Number.isFinite(smallest) ? smallest : 1;
}

export type DataGap = "uninhabited" | "nullRent" | "missingAccess";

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

function anchorVector(
  anchorTimes: AnchorTimes,
  anchorId: string,
  n: number,
): Float64Array | number[] | null {
  if (!Object.prototype.hasOwnProperty.call(anchorTimes, anchorId)) return null;
  const times = anchorTimes[anchorId];
  return times && times.length === n ? times : null;
}

export function hasTimes(anchorTimes: AnchorTimes, anchorId: string, n: number): boolean {
  return anchorVector(anchorTimes, anchorId, n) !== null;
}

function featureValues(areas: readonly AreaFeatures[]): { x: Float64Array; imputed: Uint8Array } {
  const n = areas.length;
  const nF = featureTable.length;
  const x = new Float64Array(n * nF);
  const imputed = new Uint8Array(n * nF);
  featureTable.forEach((def, j) => {
    const raw = areas.map((area) => featureValue(area, def.columns));
    const fill = ACCESS_FEATURES.has(def.key) ? null : imputationFill(areas, raw);
    for (let a = 0; a < n; a++) {
      const known = raw[a];
      let value = NaN;
      if (isFiniteNumber(known)) value = known;
      else if (fill) value = fill(a);
      x[a * nF + j] = value;
      // No known value anywhere leaves NaN (s = 0 for every area): nothing was imputed.
      if (!isFiniteNumber(known) && isFiniteNumber(value)) imputed[a * nF + j] = 1;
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

function featureValue(area: AreaFeatures, columns: readonly NumericColumn[]): number | null {
  let x = 0;
  for (const col of columns) {
    const v = area[col];
    if (!isFiniteNumber(v)) return null;
    x += v;
  }
  return x;
}

export function anchorCaps(profile: Profile): (Limit | undefined)[] {
  return profile.anchors.map(
    (anchor, m) => anchor.cap ?? (m === 0 ? profile.commuteCap : undefined),
  );
}

/** profile.commuteCap belongs to the first anchor, so it goes with it; otherwise the next anchor would inherit a cap nobody set for it. */
export function withAnchors(
  profile: Profile,
  keep: (anchor: Profile["anchors"][number]) => boolean,
): Profile {
  const anchors = profile.anchors.filter(keep);
  const first = profile.anchors[0];
  if (first === undefined || anchors[0] === first || profile.commuteCap === undefined)
    return { ...profile, anchors };
  const out: Profile = { ...profile, anchors };
  delete out.commuteCap;
  return out;
}

export const buildAreaContext: BuildAreaContext = (areas, params, profile, anchorTimes) => {
  const n = areas.length;
  const nF = FEATURE_KEYS.length;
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

  const minutes: Float64Array[] = profile.anchors.map((anchor) => {
    const row = new Float64Array(n);
    const v = anchorVector(anchorTimes, anchor.id, n);
    if (v) for (let a = 0; a < n; a++) row[a] = Number.isFinite(v[a]) && v[a]! >= 0 ? v[a]! : NaN;
    return row;
  });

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

  const excluded: ExcludedSummary = {
    uninhabited: 0,
    nullRent: 0,
    nullLifestyle: 0,
    missingAccess: 0,
    disconnected: 0,
    overBudgetFirm: 0,
    overCommuteCapFirm: 0,
  };
  const feasible = new Uint8Array(n);
  const reachableRents: number[] = [];
  const budget = profile.budget;
  const limits = { rent, sigmaRent, minutes, commuteSigma: travelSigma };
  for (let a = 0; a < n; a++) {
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
    const failure = firmFailure(limits, profile, a);
    if (failure !== null) {
      excluded[failure]++;
      continue;
    }
    feasible[a] = 1;
  }

  let scale = budget ? budget.value : median(reachableRents);
  if (!(scale > 0)) scale = median(Array.from(rent));
  if (!(scale > 0)) scale = 1;

  const ctx: AreaContext = {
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
    scale,
  };
  return ctx;
};

type LimitInputs = Pick<AreaContext, "rent" | "sigmaRent" | "minutes" | "commuteSigma">;

export type FirmMiss =
  | { limit: "budget"; rent: number; budget: number; sigma: number }
  | { limit: "commute_cap"; anchorIndex: number; minutes: number; cap: number; sd: number };

/** Reads only rent and minutes, which no limit changes, so explainRelax can test relaxed profiles against one context. */
export function firmMiss(ctx: LimitInputs, profile: Profile, a: number): FirmMiss | null {
  const budget = profile.budget;
  if (budget?.firm && !firmBudgetMet(ctx.rent[a]!, budget.value, ctx.sigmaRent[a]!)) {
    return { limit: "budget", rent: ctx.rent[a]!, budget: budget.value, sigma: ctx.sigmaRent[a]! };
  }
  const caps = anchorCaps(profile);
  for (let m = 0; m < caps.length; m++) {
    const cap = caps[m];
    const minutes = ctx.minutes[m]?.[a];
    if (!cap?.firm || minutes === undefined) continue;
    const sd = travelNoiseSd(ctx, a, minutes);
    if (!firmCapMet(minutes, cap.value, sd)) {
      return { limit: "commute_cap", anchorIndex: m, minutes, cap: cap.value, sd };
    }
  }
  return null;
}

export function firmFailure(
  ctx: LimitInputs,
  profile: Profile,
  a: number,
): "overBudgetFirm" | "overCommuteCapFirm" | null {
  const miss = firmMiss(ctx, profile, a);
  if (miss === null) return null;
  return miss.limit === "budget" ? "overBudgetFirm" : "overCommuteCapFirm";
}

export interface AreaTerms {
  hours: Float64Array;
  overCap: Float64Array;
  overBudget: Float64Array;
  scorable: Uint8Array;
}

export function capHours(profile: Profile): (number | null)[] {
  const caps = anchorCaps(profile);
  return profile.anchors.map((anchor, m) => {
    const cap = caps[m];
    return cap ? monthlyHours(cap.value, anchor.tripsPerWeek) : null;
  });
}

export function travelHours(
  minutesPerAnchor: readonly number[],
  profile: Profile,
  caps: readonly (number | null)[],
): { hours: number; overCap: number } {
  let hours = 0;
  let overCap = 0;
  profile.anchors.forEach((anchor, m) => {
    const h = monthlyHours(minutesPerAnchor[m] ?? 0, anchor.tripsPerWeek);
    hours += h;
    const tc = caps[m];
    if (tc != null) overCap += Math.max(0, h - tc);
  });
  return { hours, overCap };
}

/** Terms per (ctx, profile); both are never mutated after they are built, so one result serves every caller. */
const termsCache = new WeakMap<AreaContext, WeakMap<Profile, AreaTerms>>();

export function areaTerms(ctx: AreaContext, profile: Profile): AreaTerms {
  let byProfile = termsCache.get(ctx);
  if (!byProfile) {
    byProfile = new WeakMap();
    termsCache.set(ctx, byProfile);
  }
  let terms = byProfile.get(profile);
  if (!terms) {
    terms = computeAreaTerms(ctx, profile);
    byProfile.set(profile, terms);
  }
  return terms;
}

function computeAreaTerms(ctx: AreaContext, profile: Profile): AreaTerms {
  const n = ctx.areas.length;
  const hours = new Float64Array(n);
  const overCap = new Float64Array(n);
  const overBudget = new Float64Array(n);
  const scorable = new Uint8Array(n);
  const caps = capHours(profile);
  const B = profile.budget?.value;
  const mins: number[] = new Array(ctx.minutes.length).fill(0);
  for (let a = 0; a < n; a++) {
    let ok = dataGap(ctx.areas[a]!) === null && Number.isFinite(ctx.rent[a]!);
    for (let m = 0; m < ctx.minutes.length; m++) {
      mins[m] = ctx.minutes[m]![a]!;
      if (!Number.isFinite(mins[m])) ok = false;
    }
    if (!ok) continue;
    scorable[a] = 1;
    const t = travelHours(mins, profile, caps);
    hours[a] = t.hours;
    overCap[a] = t.overCap;
    overBudget[a] = B !== undefined ? Math.max(0, ctx.rent[a]! - B) : 0;
  }
  return { hours, overCap, overBudget, scorable };
}
