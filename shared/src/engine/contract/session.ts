import { z } from "zod";

import { EvidenceSchema, type LoggedEvidence } from "./evidence.js";
import { ProfileSchema, type Profile } from "./profile.js";
import type { BeliefSummary } from "./belief.js";
import type { HomesView } from "./home.js";
import type { ExcludedSummary, Recommendation } from "./recommendation.js";

export const SessionModeSchema = z.enum(["areas", "homes"]);
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const SessionStateSchema = z.object({
  profile: ProfileSchema,
  evidence: z.array(EvidenceSchema),
  seed: z.number().int(),
  questionsAsked: z.number().int().nonnegative().default(0),
  mode: SessionModeSchema.default("areas"),
});
export type SessionState = z.infer<typeof SessionStateSchema>;

export interface AgentStateView {
  mode: SessionMode;
  homes: HomesView | null;
  profile: Profile;
  evidence: LoggedEvidence[];
  belief: BeliefSummary;
  recommendation: Recommendation | null;
  riskYen: number | null;
  excluded: ExcludedSummary | null;
}
export interface GroundingFailure {
  figure: string;
  context: string;
}
export type AgentStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; result: unknown }
  | { type: "state"; state: AgentStateView }
  | { type: "grounding"; pass: boolean; failures: GroundingFailure[] }
  | { type: "done" }
  | { type: "error"; message: string; code?: string };

export const AgentStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("tool_call"), id: z.string(), name: z.string(), input: z.unknown() }),
  z.object({
    type: z.literal("tool_result"),
    id: z.string(),
    name: z.string(),
    ok: z.boolean(),
    result: z.unknown(),
  }),
  z.object({ type: z.literal("state"), state: z.custom<AgentStateView>() }),
  z.object({
    type: z.literal("grounding"),
    pass: z.boolean(),
    failures: z.array(z.object({ figure: z.string(), context: z.string() })),
  }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), message: z.string(), code: z.string().optional() }),
]);
