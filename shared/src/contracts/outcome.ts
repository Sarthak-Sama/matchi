import { z } from "zod";

/** Chat sessions untouched this long are deleted; the consented outcome is kept. */
export const SESSION_TTL_DAYS = 7;

/** `consent` false or absent stores nothing and removes anything stored before. */
export const sessionOutcomeRequestSchema = z.object({
  consent: z.boolean(),
  finalPick: z.string().min(1).max(100).optional(),
});
export type SessionOutcomeRequest = z.infer<typeof sessionOutcomeRequestSchema>;

export const sessionOutcomeResponseSchema = z.object({ stored: z.boolean() });
export type SessionOutcomeResponse = z.infer<typeof sessionOutcomeResponseSchema>;
