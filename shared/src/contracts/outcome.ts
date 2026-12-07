import { z } from "zod";

/** Chat sessions untouched this long are deleted; the consented outcome is kept. */
export const SESSION_TTL_DAYS = 7;

/**
 * PUT /v1/agent/session/:id/outcome (R15). `consent` is the person's opt-in to
 * keep the structured outcome of this session (profile, evidence, shortlist,
 * the area they settled on; never the chat) for fitting the engine's priors.
 * false (or never sent) stores nothing and removes anything stored before.
 */
export const sessionOutcomeRequestSchema = z.object({
  consent: z.boolean(),
  /** The area the person settled on (a pin or a like); absent while they have not. */
  finalPick: z.string().min(1).max(100).optional(),
});
export type SessionOutcomeRequest = z.infer<typeof sessionOutcomeRequestSchema>;

export const sessionOutcomeResponseSchema = z.object({ stored: z.boolean() });
export type SessionOutcomeResponse = z.infer<typeof sessionOutcomeResponseSchema>;
