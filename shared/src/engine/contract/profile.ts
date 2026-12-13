import { z } from "zod";

import type { AreaFeatures } from "./area-features.js";
import { FeatureKeySchema } from "./parameters.js";

export const PeriodSchema = z.enum(["peak", "offpeak"]);
export type Period = z.infer<typeof PeriodSchema>;

export type AnchorTimes = Record<string, Float64Array | number[]>;
export type ComputeAnchorTimes = (
  anchors: readonly Anchor[],
  areas: readonly AreaFeatures[],
) => Promise<{ times: AnchorTimes; refused: RefusedAnchor[] }>;

export const LimitSchema = z.object({ value: z.number().positive(), firm: z.boolean() });
export type Limit = z.infer<typeof LimitSchema>;

export const AnchorSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  stationId: z.string().optional(),
  point: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tripsPerWeek: z.number().positive(),
  period: PeriodSchema.default("peak"),
  lateReturn: z.boolean().optional(),
  cap: LimitSchema.optional(),
});
export type Anchor = z.infer<typeof AnchorSchema>;

export const ProfileSchema = z.object({
  anchors: z.array(AnchorSchema).default([]),
  layout: z.string().optional(),
  budget: LimitSchema.optional(),
  commuteCap: LimitSchema.optional(),
  enoughMultipliers: z.partialRecord(FeatureKeySchema, z.number().positive()).default({}),
});
export type Profile = z.infer<typeof ProfileSchema>;

export interface RefusedAnchor {
  anchorId: string;
  reason: "outside_coverage" | "no_station_within_1500m" | "unknown_station" | "no_times";
  message: string;
}
export interface ProfileResult {
  profile: Profile;
  refusedAnchors: RefusedAnchor[];
  feasibleCount: number;
  missing: ("anchor" | "trips_per_week" | "layout" | "budget")[];
}
