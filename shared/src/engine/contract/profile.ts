import { z } from "zod";

import { WishSchema } from "../../contracts/facts.js";
import { HomeKindSchema, PartySchema, PlaceSchema } from "../../contracts/homes.js";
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
// Two amounts for one rent: "180k is the most, I'd rather pay 150k".
export const BudgetSchema = LimitSchema.extend({ rather: z.number().positive().optional() });

export const AnchorSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  stationId: z.string().optional(),
  point: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tripsPerWeek: z.number().positive(),
  period: PeriodSchema.default("peak"),
  lateReturn: z.boolean().optional(),
  cap: LimitSchema.optional(),
  // Whose destination this is, from 1. Missing means person 1.
  person: z.number().int().min(1).max(6).optional(),
});
export type Anchor = z.infer<typeof AnchorSchema>;

export const HomeWantsSchema = z.object({
  types: z.array(HomeKindSchema).default([]),
  // As written in adverts, such as 1LDK. A flat must be one of these or roomier.
  layouts: z.array(z.string()).max(8).optional(),
  stayMonths: z.number().int().min(1).max(120).optional(),
  moveInBudget: LimitSchema.optional(),
  moveInBy: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  areas: z.array(z.string().min(1)).max(50).optional(),
  places: z.array(PlaceSchema).max(10).optional(),
  wishes: z.array(WishSchema).max(30).optional(),
  // In the person's own words: no fact covers them.
  openWishes: z.array(z.string().min(1).max(200)).max(10).optional(),
  asCheapAsPossible: z.boolean().optional(),
  maxDeposit: LimitSchema.extend({ value: z.number().nonnegative() }).optional(),
  maxKeyMoney: LimitSchema.extend({ value: z.number().nonnegative() }).optional(),
  party: PartySchema.optional(),
});
export type HomeWants = z.infer<typeof HomeWantsSchema>;

export const ProfileSchema = z.object({
  anchors: z.array(AnchorSchema).default([]),
  layout: z.string().optional(),
  budget: BudgetSchema.optional(),
  commuteCap: LimitSchema.optional(),
  enoughMultipliers: z.partialRecord(FeatureKeySchema, z.number().positive()).default({}),
  home: HomeWantsSchema.optional(),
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
