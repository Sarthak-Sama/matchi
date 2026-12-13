import { z } from "zod";

import { HILLINESS } from "../domain/area-profile.js";

export const areaProfileSchema = z.object({
  localityId: z.string(),
  dailyLife: z.object({
    daycare: z.number().int().min(0).optional(),
    schoolPrimary: z.number().int().min(0).optional(),
    schoolSecondary: z.number().int().min(0).optional(),
    hospital: z.number().int().min(0).optional(),
    library: z.number().int().min(0).optional(),
    gym: z.number().int().min(0).optional(),
  }),
  residents: z.object({
    densityPerKm2: z.number().min(0).optional(),
    personsPerHousehold: z.number().min(0).optional(),
    shareUnder15: z.number().min(0).max(1).optional(),
    share20to39: z.number().min(0).max(1).optional(),
    share65Plus: z.number().min(0).max(1).optional(),
    shareForeign: z.number().min(0).max(1).optional(),
  }),
  terrain: z.object({
    slopeMedianPct: z.number().min(0).optional(),
    slopeP90Pct: z.number().min(0).optional(),
    hilliness: z.enum(HILLINESS).optional(),
    elevationM: z.number().optional(),
  }),
  buildings: z.object({
    level: z.literal("ward").optional(),
    medianYearBuilt: z.number().optional(),
    shareBefore1981: z.number().min(0).max(1).optional(),
    shareSince2001: z.number().min(0).max(1).optional(),
  }),
  landTrend: z
    .object({
      change1yPct: z.number().optional(),
      change5yPct: z.number().optional(),
      change10yPct: z.number().optional(),
      pointCount: z.number().int().min(1),
      fromNearbyPoints: z.boolean(),
    })
    .optional(),
  transit: z
    .object({
      peakCrowding: z
        .object({
          operatorJa: z.string(),
          lineJa: z.string(),
          percent: z.number(),
          fiscalYear: z.number(),
        })
        .optional(),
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
  catchment: z.object({ radiusM: z.number(), walkMinutes: z.number() }),
});
export type AreaProfile = z.infer<typeof areaProfileSchema>;
