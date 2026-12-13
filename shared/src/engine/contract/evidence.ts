import { z } from "zod";

import { FeatureKeySchema } from "./parameters.js";

export const StrengthSchema = z.enum(["weak", "normal", "strong"]);
export type Strength = z.infer<typeof StrengthSchema>;
export const STRENGTH_ALPHA: Readonly<Record<Strength, number>> = {
  weak: 0.5,
  normal: 1,
  strong: 1.5,
};

export const EvidenceSourceSchema = z.enum(["tap", "text", "implicit"]);
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;
export const SOURCE_EPSILON: Readonly<Record<EvidenceSource, number>> = {
  tap: 0.02,
  text: 0.1,
  implicit: 0.3,
};

export const MagnitudeTierSchema = z.enum(["low", "medium", "high", "essential"]);
export type MagnitudeTier = z.infer<typeof MagnitudeTierSchema>;
export const MAGNITUDE_TIER_SHARE: Readonly<Record<MagnitudeTier, number>> = {
  low: 0.01,
  medium: 0.02,
  high: 0.04,
  essential: 0.08,
};

const modelEvidenceBase = {
  id: z.string().optional(),
  strength: StrengthSchema.default("normal"),
  quote: z.string().optional(),
};
const evidenceBase = {
  ...modelEvidenceBase,
  source: EvidenceSourceSchema.optional(),
  answersQuestion: z.boolean().optional(),
};
const areaId = z.string().min(1);

function evidenceMembers<B extends typeof modelEvidenceBase>(base: B) {
  return [
    z.object({ ...base, type: z.literal("prefer_area"), a: areaId, b: areaId }),
    z.object({
      ...base,
      type: z.literal("pick_from_set"),
      chosen: areaId,
      set: z.array(areaId).min(2),
    }),
    z.object({
      ...base,
      type: z.literal("reject_area"),
      rejected: areaId,
      set: z.array(areaId).min(2),
    }),
    z.object({
      ...base,
      type: z.literal("direction"),
      feature: FeatureKeySchema,
      sign: z.union([z.literal(1), z.literal(-1)]),
    }),
    z.object({
      ...base,
      type: z.literal("magnitude"),
      feature: FeatureKeySchema,
      tier: MagnitudeTierSchema,
    }),
    z.object({
      ...base,
      type: z.literal("compare_importance"),
      more: FeatureKeySchema,
      less: FeatureKeySchema,
    }),
    z.object({
      ...base,
      type: z.literal("time_tradeoff"),
      yen: z.number().positive(),
      minutes: z.number().positive(),
      accept: z.boolean(),
      tripsPerWeek: z.number().positive().optional(),
    }),
    z.object({ ...base, type: z.literal("like_area"), area: areaId }),
    z.object({ ...base, type: z.literal("dislike_area"), area: areaId }),
    z.object({ ...base, type: z.literal("no_preference"), feature: FeatureKeySchema }),
    z.object({
      ...base,
      type: z.literal("household"),
      kids: z.boolean().optional(),
      pets: z.boolean().optional(),
      car: z.boolean().optional(),
    }),
    z.object({
      ...base,
      type: z.literal("amenity_tradeoff"),
      feature: FeatureKeySchema,
      yen: z.number().positive(),
      accept: z.boolean(),
    }),
    z.object({ ...base, type: z.literal("rank_areas"), ranked: z.array(areaId).min(2).max(5) }),
  ] as const;
}
export const EvidenceSchema = z.discriminatedUnion("type", [
  ...evidenceMembers(evidenceBase),
  z.object({
    ...evidenceBase,
    type: z.literal("viewed_area"),
    area: areaId,
    seconds: z.number().positive(),
  }),
]);
export const ModelEvidenceSchema = z.discriminatedUnion("type", evidenceMembers(modelEvidenceBase));
export type Evidence = z.infer<typeof EvidenceSchema>;
export type EvidenceType = Evidence["type"];
export type LoggedEvidence = Evidence & { id: string };

export interface EngineError {
  code: "invalid_evidence" | "unknown_area" | "unknown_evidence_id" | "profile_incomplete";
  message: string;
}
export type ObserveResult =
  | { ok: true; id: string; predictive: number; surprising: boolean; conflictsWith?: string }
  | { ok: false; error: EngineError };
