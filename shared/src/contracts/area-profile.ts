import { z } from "zod";

import { CATCHMENT_RADIUS_M, WALK_DETOUR_FACTOR, WALK_SPEED_M_PER_MIN } from "../config/scoring.js";

// Counts are over places reachable along streets within this distance (D13).
const WALK_CATCHMENT_M = CATCHMENT_RADIUS_M * WALK_DETOUR_FACTOR;
import type { AreaFeatures } from "../engine/types.js";

/**
 * GET /v1/agent/areas/:localityId/profile: what the area sheet shows beyond the shortlist item.
 * Every figure is optional: a missing one means "no data", never zero.
 */
export const areaProfileSchema = z.object({
  localityId: z.string(),
  /** OSM places within the catchment (median over sample points of the area), as whole counts. */
  dailyLife: z.object({
    daycare: z.number().int().min(0).optional(),
    schoolPrimary: z.number().int().min(0).optional(),
    schoolSecondary: z.number().int().min(0).optional(),
    hospital: z.number().int().min(0).optional(),
    library: z.number().int().min(0).optional(),
    gym: z.number().int().min(0).optional(),
  }),
  /** 2020 census. Shares are 0 to 1. */
  residents: z.object({
    densityPerKm2: z.number().min(0).optional(),
    personsPerHousehold: z.number().min(0).optional(),
    shareUnder15: z.number().min(0).max(1).optional(),
    share20to39: z.number().min(0).max(1).optional(),
    share65Plus: z.number().min(0).max(1).optional(),
    shareForeign: z.number().min(0).max(1).optional(),
  }),
  /** Land slope from the GSI 5 m elevation model. Absent when not imported. */
  terrain: z.object({
    /** Typical slope of the land in percent (rise over run x 100), rounded to 0.1. */
    slopeMedianPct: z.number().min(0).optional(),
    /** Slope the steeper tenth of the land reaches, percent. */
    slopeP90Pct: z.number().min(0).optional(),
    hilliness: z.enum(["flat", "gentle", "hilly", "steep"]).optional(),
    /** Typical height above sea level, metres. */
    elevationM: z.number().optional(),
  }),
  /** Age of homes, from the 2023 housing survey. Ward level: every area of a ward shows its ward's figure. */
  buildings: z.object({
    level: z.literal("ward").optional(),
    /** Median year built, rounded to the year. */
    medianYearBuilt: z.number().optional(),
    /** Share (0 to 1) of homes built before 1981, the old earthquake code. */
    shareBefore1981: z.number().min(0).max(1).optional(),
    /** Share (0 to 1) of homes built since 2001. */
    shareSince2001: z.number().min(0).max(1).optional(),
  }),
  /**
   * Change of the official residential land price (地価公示 survey points) over 1, 5 and 10 years: the median
   * over the points in the area, or over the nearest few when the area has fewer than two. Land price, not rent.
   * Absent when no survey point is close enough.
   */
  landTrend: z
    .object({
      change1yPct: z.number().optional(),
      change5yPct: z.number().optional(),
      change10yPct: z.number().optional(),
      pointCount: z.number().int().min(1),
      /** True when any point used lies outside the area, so the figure is not about this area alone. */
      fromNearbyPoints: z.boolean(),
    })
    .optional(),
  /**
   * Added by the API from the line_crowding and station_last_train tables (R9); absent when neither is known.
   * Names are Japanese as published.
   */
  transit: z
    .object({
      /** MLIT peak-hour load of the busiest section of the most crowded line at the nearest stations. */
      peakCrowding: z
        .object({ operatorJa: z.string(), lineJa: z.string(), percent: z.number(), fiscalYear: z.number() })
        .optional(),
      /** Latest weekday departure at the nearest station with timetable data, any direction; "HH:MM", 00:xx is after midnight. */
      lastTrain: z
        .object({ stationJa: z.string(), walkMinutes: z.number(), latest: z.string(), operatorJa: z.string(), lineJa: z.string() })
        .optional(),
    })
    .optional(),
  /** How far "nearby" reaches for the counts. */
  catchment: z.object({ radiusM: z.number(), walkMinutes: z.number() }),
});
export type AreaProfile = z.infer<typeof areaProfileSchema>;

const present = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const rounded = (v: number | null | undefined, places: number): number | undefined =>
  present(v) ? Math.round(v * 10 ** places) / 10 ** places : undefined;

/** Drops the keys whose value is undefined, so JSON carries only what is known. */
function defined<T extends Record<string, number | undefined>>(o: T): { [K in keyof T]?: number } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: number };
}

export type Hilliness = "flat" | "gentle" | "hilly" | "steep";

/**
 * Words for a locality's median land slope (percent). The cut points sit at about the
 * 45th, 82nd and 95th percentile of the 937 localities (median 1.6%): flat is the bulk
 * of the eastern lowlands, steep is the Yamanote valley sides such as Motoazabu.
 */
export function hillinessOf(medianSlopePct: number): Hilliness {
  if (medianSlopePct < 1.5) return "flat";
  if (medianSlopePct < 3) return "gentle";
  if (medianSlopePct < 5) return "hilly";
  return "steep";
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

function landTrendOf(a: LandTrendFields): Pick<AreaProfile, "landTrend"> {
  const changes = defined({
    change1yPct: rounded(a.land_change_1y_pct, 1),
    change5yPct: rounded(a.land_change_5y_pct, 1),
    change10yPct: rounded(a.land_change_10y_pct, 1),
  });
  if (Object.keys(changes).length === 0 || !present(a.land_trend_points)) return {};
  return { landTrend: { ...changes, pointCount: a.land_trend_points, fromNearbyPoints: (a.land_trend_farthest_m ?? 0) > 0 } };
}

/** Built from the in-memory feature row; no query. */
export function areaProfileOf(a: AreaFeatures & LandTrendFields): AreaProfile {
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
      ...(present(a.slope_median_pct) ? { hilliness: hillinessOf(a.slope_median_pct) } : {}),
    },
    buildings: {
      ...defined({
        medianYearBuilt: rounded(a.building_median_year, 0),
        shareBefore1981: rounded(a.building_share_before_1981, 2),
        shareSince2001: rounded(a.building_share_since_2001, 2),
      }),
      ...(present(a.building_median_year) ? { level: "ward" as const } : {}),
    },
    ...landTrendOf(a),
    catchment: { radiusM: WALK_CATCHMENT_M, walkMinutes: Math.round(WALK_CATCHMENT_M / WALK_SPEED_M_PER_MIN) },
  };
}
