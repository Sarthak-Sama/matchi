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

/** Built from the in-memory feature row; no query. */
export function areaProfileOf(a: AreaFeatures): AreaProfile {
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
    catchment: { radiusM: WALK_CATCHMENT_M, walkMinutes: Math.round(WALK_CATCHMENT_M / WALK_SPEED_M_PER_MIN) },
  };
}
