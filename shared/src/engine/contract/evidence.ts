import { z } from "zod";

import { FEATURE_KEYS, HOME_FEATURE_KEYS, WeightKeySchema } from "./parameters.js";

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
      feature: WeightKeySchema,
      sign: z.union([z.literal(1), z.literal(-1)]),
    }),
    z.object({
      ...base,
      type: z.literal("magnitude"),
      feature: WeightKeySchema,
      tier: MagnitudeTierSchema,
    }),
    z.object({
      ...base,
      type: z.literal("compare_importance"),
      more: WeightKeySchema,
      less: WeightKeySchema,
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
    z.object({ ...base, type: z.literal("no_preference"), feature: WeightKeySchema }),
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
      feature: WeightKeySchema,
      yen: z.number().positive(),
      accept: z.boolean(),
    }),
    z.object({ ...base, type: z.literal("rank_areas"), ranked: z.array(areaId).min(2).max(5) }),
  ] as const;
}
const viewedArea = z.object({
  ...evidenceBase,
  type: z.literal("viewed_area"),
  area: areaId,
  seconds: z.number().positive(),
});

const yen = z.number().finite();
const styleNumbers = {
  z: z.array(z.number().finite()).min(1).max(64),
  words: z.array(z.number().finite()).max(100),
};
// The numbers a home had when the person judged it, so replay never needs the listing.
export const HomeVectorSchema = z.object({
  v: z.literal(1),
  house: z.string().min(1),
  room: z.string().min(1).nullable(),
  savedYen: yen.nonnegative(),
  overBudgetYen: yen.nonnegative(),
  onceYen: yen,
  oddYen: yen,
  hours: z.number().finite().nonnegative(),
  overCapHours: z.number().finite().nonnegative(),
  // The area features, then the home features, in the order of their keys.
  sat: z.array(z.number().finite()).length(FEATURE_KEYS.length + HOME_FEATURE_KEYS.length),
  // What its photos looked like. Missing when no photo of the inside was read.
  look: z.object({ space: z.string().min(1), ...styleNumbers }).optional(),
});
export type HomeVector = z.infer<typeof HomeVectorSchema>;

export const StyleRefSchema = z.object({
  photo: z.string().min(1),
  ...styleNumbers,
});
export type StyleRef = z.infer<typeof StyleRefSchema>;

export const RejectReasonSchema = z.enum([
  "cost",
  "looks",
  "too_far",
  "too_small",
  "condition",
  "shared",
  "area",
]);
export type RejectReason = z.infer<typeof RejectReasonSchema>;

const homeMembers = [
  z.object({
    ...evidenceBase,
    type: z.literal("choose_home"),
    chosen: HomeVectorSchema,
    over: z.array(HomeVectorSchema).min(1).max(5),
    // When, so a saved home can say what changed since. Nothing ranks by it.
    at: z.iso.datetime().optional(),
  }),
  z.object({
    ...evidenceBase,
    type: z.literal("reject_home"),
    home: HomeVectorSchema,
    set: z.array(HomeVectorSchema).min(1).max(5),
    reason: RejectReasonSchema.optional(),
  }),
  z.object({
    ...evidenceBase,
    type: z.literal("pick_style"),
    space: z.string().min(1),
    chosen: z.array(StyleRefSchema).min(1).max(4),
    rejected: z.array(StyleRefSchema).min(1).max(12),
  }),
  z.object({
    ...evidenceBase,
    type: z.literal("style_word"),
    word: z.string().min(1).max(60),
    sign: z.union([z.literal(1), z.literal(-1)]),
    space: z.string().min(1),
  }),
] as const;

const areaMembers = [...evidenceMembers(evidenceBase), viewedArea] as const;
export const EvidenceSchema = z.discriminatedUnion("type", [...areaMembers, ...homeMembers]);
// What a browser may send. Home and style numbers come only from our own inventory.
export const ClientEvidenceSchema = z.discriminatedUnion("type", areaMembers);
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
