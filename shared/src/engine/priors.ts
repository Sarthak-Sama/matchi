import { z } from "zod";

import { ARCHETYPES } from "./types.js";

export const LAYOUT_CLASSES = ["one_room", "mid", "large"] as const;
export type LayoutClass = (typeof LAYOUT_CLASSES)[number];
const ONE_ROOM_MAX_SQM = 25;
const MID_MAX_SQM = 40;

export function layoutClassOf(layoutSqm: number | undefined): LayoutClass | null {
  if (layoutSqm === undefined || !Number.isFinite(layoutSqm)) return null;
  if (layoutSqm <= ONE_ROOM_MAX_SQM) return "one_room";
  if (layoutSqm <= MID_MAX_SQM) return "mid";
  return "large";
}

/** A fitted shift stays within e^+-1 (a factor of 2.7) of the hand-set median, whatever the data say. */
export const MAX_LOG_SHIFT = 1;
export const MIN_ARCHETYPE_PROB = 0.005;

const MixSchema = z
  .array(z.number().min(0).max(1))
  .length(ARCHETYPES.length)
  .refine((p) => Math.abs(p.reduce((s, x) => s + x, 0) - 1) < 1e-6, "a mix sums to 1");
const ShiftSchema = z.number().min(-MAX_LOG_SHIFT).max(MAX_LOG_SHIFT);

export const ScaleShiftSchema = z.object({
  affluence: ShiftSchema,
  appetite: ShiftSchema,
  timeValue: ShiftSchema,
});
export type ScaleShift = z.infer<typeof ScaleShiftSchema>;

export const FittedPriorsSchema = z.object({
  kind: z.literal("matchi-fitted-priors"),
  version: z.string().min(1),
  /** False when the sample gate was not met: the numbers are the hand-set priors and the engine ignores the file. */
  fitted: z.boolean(),
  sessions: z.number().int().nonnegative(),
  mix: z.object({ one_room: MixSchema, mid: MixSchema, large: MixSchema }),
  scaleShift: ScaleShiftSchema,
  source: z.enum(["session-fit", "public-statistics"]).optional(),
  fittedAt: z.string().optional(),
  info: z.record(z.string(), z.unknown()).optional(),
});
export type FittedPriors = z.infer<typeof FittedPriorsSchema>;

export function usableFittedPriors(raw: unknown): FittedPriors | null {
  const parsed = FittedPriorsSchema.safeParse(raw);
  return parsed.success && parsed.data.fitted ? parsed.data : null;
}

export const ARCHETYPE_PRIOR_BY_LAYOUT: Readonly<Record<LayoutClass, readonly number[]>> = {
  one_room: [0.35, 0.4, 0.05, 0.02, 0.18],
  mid: [0.1, 0.3, 0.3, 0.1, 0.2],
  large: [0.03, 0.1, 0.3, 0.42, 0.15],
};

export const HAND_SET_PRIORS: FittedPriors = {
  kind: "matchi-fitted-priors",
  version: "hand-set",
  fitted: false,
  sessions: 0,
  mix: {
    one_room: [...ARCHETYPE_PRIOR_BY_LAYOUT.one_room],
    mid: [...ARCHETYPE_PRIOR_BY_LAYOUT.mid],
    large: [...ARCHETYPE_PRIOR_BY_LAYOUT.large],
  },
  scaleShift: { affluence: 0, appetite: 0, timeValue: 0 },
};
