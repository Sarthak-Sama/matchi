import type { ComputeAnchorTimes } from "@tokyo/shared";
import type { z } from "zod";

import type { DbPool, ReadPool } from "../db.js";
import type { HomesService } from "../homes/service.js";
import type { FeatureStore } from "./feature-store.js";
import type { AgentSession } from "./session.js";
import type { ComputeRouteFacts } from "./route-facts.js";

export interface ToolContext {
  session: AgentSession;
  features: Pick<FeatureStore, "areas" | "areaIndex" | "params"> &
    Partial<Pick<FeatureStore, "sources" | "aliases">>;
  computeAnchorTimes: ComputeAnchorTimes;
  computeRouteFacts: ComputeRouteFacts;
  pool: DbPool;
  queryAreasEnabled: boolean;
  agentReadPool?: ReadPool;
  // Missing while home search is off.
  homes?: HomesService;
  onError?: (err: unknown) => void;
  // The person's words this turn, to check what the model says they said.
  message?: string;
}

export type ToolErrorCode =
  | "invalid_input"
  | "unknown_tool"
  | "unknown_area"
  | "unknown_home"
  | "homes_unavailable"
  | "unknown_evidence_id"
  | "unknown_layout"
  | "same_area"
  | "profile_incomplete"
  | "anchor_times_unavailable"
  | "lookup_failed"
  | "engine_error"
  | "budget_exceeded"
  | "disabled"
  | "sql_rejected"
  | "query_failed";

export interface ToolError {
  code: ToolErrorCode;
  message: string;
  details?: unknown;
}

export type ToolResult = { ok: true; result: unknown } | { ok: false; error: ToolError };

export interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  // Puts arguments the model misplaced where the schema has them.
  tidy?(input: unknown): unknown;
  run(input: z.output<S>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

export class ToolFailure extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ToolFailure";
  }
}

export const fail = (code: ToolErrorCode, message: string, details?: unknown): ToolResult => ({
  ok: false,
  error: details === undefined ? { code, message } : { code, message, details },
});

export const ok = (result: unknown): ToolResult => ({ ok: true, result });
