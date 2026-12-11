// What a failed turn is called and what the person is told. The detail (a
// Postgres message, a provider status) goes to the server log only.
import { ModelHttpError, ModelTruncatedError } from "./model-client.js";

export type TurnErrorCode =
  "MODEL_TIMEOUT" | "MODEL_UNAVAILABLE" | "DATABASE_UNAVAILABLE" | "TURN_FAILED";

export const TURN_ERROR_MESSAGES: Readonly<Record<TurnErrorCode, string>> = {
  MODEL_TIMEOUT: "The guide took too long to answer.",
  MODEL_UNAVAILABLE: "The guide is unavailable right now.",
  DATABASE_UNAVAILABLE: "The area data is unavailable right now.",
  TURN_FAILED: "Something went wrong answering that.",
};

export const SESSION_TOKEN_LIMIT_MESSAGE =
  "This session has used all its allowance; start a new one.";

export const turnLimitMessage = (maxTurns: number): string =>
  `This session has reached ${String(maxTurns)} turns; start a new one.`;

/** What the page is told when a tool fails; the model still gets the full error. */
export const TOOL_FAILED_MESSAGE = "That step could not be completed.";

// A Postgres SQLSTATE ("57014"), or the socket errors of an unreachable database.
const SQLSTATE = /^[0-9A-Z]{5}$/;
const CONNECTION_ERRORS = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND"]);
const POOL_ERRORS = /timeout exceeded when trying to connect|connection terminated/i;

function isDatabaseError(err: Error): boolean {
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && (SQLSTATE.test(code) || CONNECTION_ERRORS.has(code))) return true;
  return POOL_ERRORS.test(err.message);
}

export function classifyTurnError(err: unknown): TurnErrorCode {
  if (!(err instanceof Error)) return "TURN_FAILED";
  if (err.name === "TimeoutError") return "MODEL_TIMEOUT";
  if (err instanceof ModelHttpError || err instanceof ModelTruncatedError)
    return "MODEL_UNAVAILABLE";
  if (isDatabaseError(err)) return "DATABASE_UNAVAILABLE";
  return "TURN_FAILED";
}
