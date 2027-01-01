import { z } from "zod";

import { HomeVectorSchema, RejectReasonSchema } from "../engine/contract/evidence.js";

export const SESSION_TTL_DAYS = 7;
export const MAX_SHOWN_HOMES = 100;

const HomeIdSchema = z.string().min(1).max(100);

export const TOOK_NONE = "none";
// Stored in final_pick beside area ids, so the two are never mixed up.
export const tookPick = (homeId: string): string => `home:${homeId}`;

export const sessionOutcomeRequestSchema = z.object({
  consent: z.boolean(),
  finalPick: z.string().min(1).max(100).optional(),
  // Every home on the page now, in order. Ids only: the numbers come from the server.
  shown: z.array(HomeIdSchema).max(MAX_SHOWN_HOMES).optional(),
  // "Did you take one of these?": a home, "none", or null to never be asked again.
  took: HomeIdSchema.nullable().optional(),
});
export type SessionOutcomeRequest = z.infer<typeof sessionOutcomeRequestSchema>;

export const sessionOutcomeResponseSchema = z.object({ stored: z.boolean() });
export type SessionOutcomeResponse = z.infer<typeof sessionOutcomeResponseSchema>;

export interface SessionOutcomeView {
  stored: boolean;
  // The homes to ask "Did you take one of these?" about. Null when it is not the time to ask.
  tookOneOf: { id: string; name: string }[] | null;
}

// What a home was like when it was on screen: numbers and ids, never its look, name or link.
export const ShownHomeSchema = HomeVectorSchema.omit({ look: true });
export const HomeScreenSchema = z.object({
  n: z.number().int().nonnegative(),
  homes: z.array(ShownHomeSchema),
});
export const HomeScreensSchema = z.array(HomeScreenSchema);
export type HomeScreen = z.infer<typeof HomeScreenSchema>;

export const HomeActionSchema = z.object({
  // The answer's id in the conversation.
  id: z.string().min(1),
  kind: z.enum(["choose", "reject"]),
  house: z.string().min(1),
  // The one home it was compared with, when only two were asked about.
  over: z.string().min(1).optional(),
  reason: RejectReasonSchema.optional(),
  // The screen it was made from. Null when that is not known, and nothing is learned from it.
  screen: z.number().int().nonnegative().nullable(),
});
export const HomeActionsSchema = z.array(HomeActionSchema);
export type HomeAction = z.infer<typeof HomeActionSchema>;
