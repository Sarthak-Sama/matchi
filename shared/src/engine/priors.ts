// R15: the parts of the prior that can be fitted from labelled sessions.
// Absent, the engine uses the hand-set values in belief.ts and behaves exactly
// as before; present, they replace the archetype mix per layout class and move
// the mean of three latent scales (log-medians of affluence, appetite and the
// time-value residual). Pure data and validation; the fit itself lives in
// scripts/src/fit-priors.
import { z } from "zod";

import { ARCHETYPES } from "./types.js";

/** Layout size classes by mid size: one-room (1R, 1K), mid (1DK, 1LDK), large (2K/2DK and up). */
export const LAYOUT_CLASSES = ["one_room", "mid", "large"] as const;
export type LayoutClass = (typeof LAYOUT_CLASSES)[number];
const ONE_ROOM_MAX_SQM = 25;
const MID_MAX_SQM = 40;

export function layoutClassOf(layoutSqm: number): LayoutClass {
  return layoutSqm <= ONE_ROOM_MAX_SQM ? "one_room" : layoutSqm <= MID_MAX_SQM ? "mid" : "large";
}

/** A fitted shift stays within e^+-1 (a factor of 2.7) of the hand-set median, whatever the data say. */
export const MAX_LOG_SHIFT = 1;
/** Smallest probability the fit may give an archetype, so no archetype is ever ruled out by a small sample. */
export const MIN_ARCHETYPE_PROB = 0.005;

const MixSchema = z
  .array(z.number().min(0).max(1))
  .length(ARCHETYPES.length)
  .refine((p) => Math.abs(p.reduce((s, x) => s + x, 0) - 1) < 1e-6, "a mix sums to 1");
const ShiftSchema = z.number().min(-MAX_LOG_SHIFT).max(MAX_LOG_SHIFT);

/** Log shifts on the medians of the three latent scales: affluence, appetite, and the c_T residual given affluence. 0 = hand-set. */
export const ScaleShiftSchema = z.object({
  affluence: ShiftSchema,
  appetite: ShiftSchema,
  timeValue: ShiftSchema,
});
export type ScaleShift = z.infer<typeof ScaleShiftSchema>;

export const FittedPriorsSchema = z.object({
  kind: z.literal("matchi-fitted-priors"),
  /** Identifies the fit; stored with whatever it produced. */
  version: z.string().min(1),
  /** False when the sample gate was not met: the numbers are the hand-set priors and the engine ignores the file. */
  fitted: z.boolean(),
  /** Sessions the fit used. */
  sessions: z.number().int().nonnegative(),
  /** Archetype probabilities per layout class, in ARCHETYPES order. */
  mix: z.object({ one_room: MixSchema, mid: MixSchema, large: MixSchema }),
  scaleShift: ScaleShiftSchema,
  /** What the numbers come from: consented sessions (the default when absent) or public statistics (derive-public-priors.ts). */
  source: z.enum(["session-fit", "public-statistics"]).optional(),
  fittedAt: z.string().optional(),
  /** How it was fitted (gate, pseudo-counts, sessions per class); not read by the engine. */
  info: z.record(z.string(), z.unknown()).optional(),
});
export type FittedPriors = z.infer<typeof FittedPriorsSchema>;

/** Parses a priors file; null when it is not valid or was not fitted (the sample gate was not met). */
export function usableFittedPriors(raw: unknown): FittedPriors | null {
  const parsed = FittedPriorsSchema.safeParse(raw);
  return parsed.success && parsed.data.fitted ? parsed.data : null;
}
