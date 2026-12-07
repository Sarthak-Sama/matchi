import { z } from "zod";

import { HILLINESS } from "../domain/area-profile.js";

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
    hilliness: z.enum(HILLINESS).optional(),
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
   * Added by the API from the line_crowding and station_last_train tables; absent when neither is known.
   * Names are Japanese as published.
   */
  transit: z
    .object({
      /** MLIT peak-hour load of the busiest section of the most crowded line at the nearest stations. */
      peakCrowding: z
        .object({
          operatorJa: z.string(),
          lineJa: z.string(),
          percent: z.number(),
          fiscalYear: z.number(),
        })
        .optional(),
      /** Latest weekday departure at the nearest station with timetable data, any direction; "HH:MM", 00:xx is after midnight. */
      lastTrain: z
        .object({
          stationJa: z.string(),
          walkMinutes: z.number(),
          latest: z.string(),
          operatorJa: z.string(),
          lineJa: z.string(),
        })
        .optional(),
    })
    .optional(),
  /** How far "nearby" reaches for the counts. */
  catchment: z.object({ radiusM: z.number(), walkMinutes: z.number() }),
});
export type AreaProfile = z.infer<typeof areaProfileSchema>;
