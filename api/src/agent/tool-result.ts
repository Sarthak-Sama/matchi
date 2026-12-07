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

export type ToolFailure = { ok: false; error: ToolError };

export type ToolResult = { ok: true; result: unknown } | ToolFailure;

export const fail = (code: ToolErrorCode, message: string, details?: unknown): ToolFailure => ({
  ok: false,
  error: details === undefined ? { code, message } : { code, message, details },
});

export const ok = (result: unknown): ToolResult => ({ ok: true, result });
