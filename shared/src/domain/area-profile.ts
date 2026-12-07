import { CATCHMENT_RADIUS_M, WALK_DETOUR_FACTOR, WALK_SPEED_M_PER_MIN } from "../config/scoring.js";
import type { AreaProfile } from "../contracts/area-profile.js";
import type { AreaFeatures } from "../engine/types.js";
import { isFiniteNumber } from "./stats.js";

export const HILLINESS = ["flat", "gentle", "hilly", "steep"] as const;
export type Hilliness = (typeof HILLINESS)[number];

const WALK_CATCHMENT_M = CATCHMENT_RADIUS_M * WALK_DETOUR_FACTOR;

function rounded(v: number | null | undefined, places: number): number | undefined {
  if (!isFiniteNumber(v)) return undefined;
  return Math.round(v * 10 ** places) / 10 ** places;
}

function defined<K extends string>(o: Record<K, number | undefined>): Partial<Record<K, number>> {
  const known: Partial<Record<K, number>> = {};
  for (const key of Object.keys(o) as K[]) {
    if (o[key] !== undefined) known[key] = o[key];
  }
  return known;
}

/**
 * Land-price trend columns merged into the feature rows by the API (migration 0050). Kept here rather than in
 * AreaFeatures: it is a fact for the user, not an input of the engine.
 */
export interface LandTrendFields {
  land_change_1y_pct?: number | null;
  land_change_5y_pct?: number | null;
  land_change_10y_pct?: number | null;
  /** Survey points the changes are medians over, and metres from the locality to the farthest used (0 = all inside). */
  land_trend_points?: number | null;
  land_trend_farthest_m?: number | null;
}

export function hillinessOf(medianSlopePct: number): Hilliness {
  if (medianSlopePct < 1.5) return "flat";
  if (medianSlopePct < 3) return "gentle";
  if (medianSlopePct < 5) return "hilly";
  return "steep";
}

function landTrendOf(a: LandTrendFields): Pick<AreaProfile, "landTrend"> {
  const changes = defined({
    change1yPct: rounded(a.land_change_1y_pct, 1),
    change5yPct: rounded(a.land_change_5y_pct, 1),
    change10yPct: rounded(a.land_change_10y_pct, 1),
  });
  if (Object.keys(changes).length === 0 || !isFiniteNumber(a.land_trend_points)) return {};
  return {
    landTrend: {
      ...changes,
      pointCount: a.land_trend_points,
      fromNearbyPoints: (a.land_trend_farthest_m ?? 0) > 0,
    },
  };
}

export function areaProfileOf(a: AreaFeatures & LandTrendFields): AreaProfile {
  const hilliness = isFiniteNumber(a.slope_median_pct)
    ? hillinessOf(a.slope_median_pct)
    : undefined;
  return {
    localityId: a.locality_id,
    dailyLife: defined({
      daycare: rounded(a.daycare_count, 0),
      schoolPrimary: rounded(a.school_primary_count, 0),
      schoolSecondary: rounded(a.school_secondary_count, 0),
      hospital: rounded(a.hospital_count, 0),
      library: rounded(a.library_count, 0),
      gym: rounded(a.gym_count, 0),
    }),
    residents: defined({
      densityPerKm2: rounded(a.population_density_per_km2, 0),
      personsPerHousehold: rounded(a.persons_per_household, 1),
      shareUnder15: rounded(a.share_age_0_14, 3),
      share20to39: rounded(a.share_age_20_39, 3),
      share65Plus: rounded(a.share_age_65_plus, 3),
      shareForeign: rounded(a.share_foreign, 3),
    }),
    terrain: {
      ...defined({
        slopeMedianPct: rounded(a.slope_median_pct, 1),
        slopeP90Pct: rounded(a.slope_p90_pct, 1),
        elevationM: rounded(a.elevation_median_m, 0),
      }),
      ...(hilliness ? { hilliness } : {}),
    },
    buildings: {
      ...defined({
        medianYearBuilt: rounded(a.building_median_year, 0),
        shareBefore1981: rounded(a.building_share_before_1981, 2),
        shareSince2001: rounded(a.building_share_since_2001, 2),
      }),
      ...(isFiniteNumber(a.building_median_year) ? { level: "ward" as const } : {}),
    },
    ...landTrendOf(a),
    catchment: {
      radiusM: WALK_CATCHMENT_M,
      walkMinutes: Math.round(WALK_CATCHMENT_M / WALK_SPEED_M_PER_MIN),
    },
  };
}
