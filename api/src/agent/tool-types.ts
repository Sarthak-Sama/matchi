import type { ComputeAnchorTimes } from "@tokyo/shared";
import type { z } from "zod";

import type { DbPool, ReadPool } from "../db.js";
import type { FeatureStore } from "./feature-store.js";
import type { AgentSession } from "./session.js";

export interface ToolContext {
  session: AgentSession;
  /** sources and aliases are optional so a partial store still works. */
  features: Pick<FeatureStore, "areas" | "areaIndex" | "params"> & Partial<Pick<FeatureStore, "sources" | "aliases">>;
  computeAnchorTimes: ComputeAnchorTimes;
  pool: DbPool;
  queryAreasEnabled: boolean;
  /** Single-connection pool of the read-only agent role; without it query_areas is disabled. */
  agentReadPool?: ReadPool;
}

export type ToolErrorCode =
  | "invalid_input"
  | "unknown_tool"
  | "unknown_area"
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
  run(input: z.output<S>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

/** Thrown inside a tool's `run`; the dispatcher answers with it as the typed error result. */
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

export function omit<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !(keys as readonly PropertyKey[]).includes(k))) as Omit<T, K>;
}
