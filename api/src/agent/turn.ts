import type { AgentStreamEvent } from "@tokyo/shared";

import type { AgentLimits } from "../config.js";
import type { TurnErrorCode } from "./errors.js";
import type { GroundingResult } from "./grounding.js";
import type { ChatMessage, ModelClient, ModelRequest, ModelResponse } from "./model-client.js";
import type { ToolContext } from "./tool-types.js";
import type { AgentTools } from "./tools.js";

export const MAX_TOOL_CALLS_PER_TURN = 6;
export const MAX_TURNS_PER_SESSION = 40;
// Turns use 25-54k tokens at p95 and about 27k on average, so 40 turns fit in the session cap.
const MAX_TOKENS_PER_TURN = 80_000;
const MAX_TOKENS_PER_SESSION = 1_200_000;
/** Including the one grounding retry: up to 6 tool-phase calls plus 1 retry. */
export const MAX_MODEL_CALLS_PER_TURN = 7;

interface ModelCallRecord {
  ms: number;
  promptTokens: number | null;
  completionTokens: number | null;
  finishReason: string | null;
}

interface ToolCallRecord {
  name: string;
  ok: boolean;
  ms: number;
}

interface GroundingRecord {
  pass: boolean;
  /** The figures and claims no tool result backed. */
  unmatched: string[];
  /** The reply carried tool-call markup. */
  markup: boolean;
}

export interface TurnLimits {
  maxTokensPerTurn: number;
  maxTokensPerSession: number;
  /** Yen per million tokens; the turn's cost is recorded only when both are set. */
  prices: { inputYenPerMtok: number; outputYenPerMtok: number } | null;
}

export const DEFAULT_LIMITS: TurnLimits = {
  maxTokensPerTurn: MAX_TOKENS_PER_TURN,
  maxTokensPerSession: MAX_TOKENS_PER_SESSION,
  prices: null,
};

export function turnLimitsFrom(limits: AgentLimits): TurnLimits {
  const input = limits.AGENT_YEN_PER_MTOK_INPUT;
  const output = limits.AGENT_YEN_PER_MTOK_OUTPUT;
  return {
    maxTokensPerTurn: limits.AGENT_MAX_TOKENS_PER_TURN ?? MAX_TOKENS_PER_TURN,
    maxTokensPerSession: limits.AGENT_MAX_TOKENS_PER_SESSION ?? MAX_TOKENS_PER_SESSION,
    prices:
      input !== undefined && output !== undefined
        ? { inputYenPerMtok: input, outputYenPerMtok: output }
        : null,
  };
}

/** `ok`, or the code of the error event the turn ended on. */
type TurnOutcome = "ok" | "TURN_LIMIT" | "SESSION_TOKEN_LIMIT" | TurnErrorCode;

/** What one turn did, for the agent_events row and the log line. */
export interface TurnRecord {
  /** The request id. */
  traceId: string;
  ms: number;
  /** The turn id was already answered: the stored reply was sent and no model ran. */
  replayed: boolean;
  outcome: TurnOutcome;
  modelCalls: ModelCallRecord[];
  toolCalls: ToolCallRecord[];
  /** The reply as the model first wrote it, and the one the page got. Null when no reply was checked. */
  firstGrounding: GroundingRecord | null;
  finalGrounding: GroundingRecord | null;
  fallbackUsed: boolean;
  markupLeaked: boolean;
  /** Yen for the turn's tokens; null when no prices are configured. */
  costYen: number | null;
}

export interface RunTurnInput {
  traceId: string;
  message: string;
  model: ModelClient;
  tools: AgentTools;
  toolContext: ToolContext;
  columnComments: Readonly<Record<string, string>>;
  emit: (event: AgentStreamEvent) => void;
  signal?: AbortSignal;
  /** Where the detail of a failed turn goes; the page only ever sees a typed code. */
  onError?: (err: unknown) => void;
  /** Client-chosen id; a repeat of an answered one replays the stored reply. */
  turnId?: string;
  /** After each round that changed the engine, so the route can save before the next model call. */
  onMutated?: () => Promise<void>;
  /** Token caps and prices; defaults to the caps above with no prices. */
  limits?: TurnLimits;
}

/** A model call that adds itself to the turn record. */
export type Complete = (request: ModelRequest) => Promise<ModelResponse>;

/** What the phases of one turn share. */
export interface Turn {
  input: RunTurnInput;
  record: TurnRecord;
  messages: ChatMessage[];
  complete: Complete;
  limits: TurnLimits;
}

export function newTurnRecord(traceId: string): TurnRecord {
  return {
    traceId,
    ms: 0,
    replayed: false,
    outcome: "ok",
    modelCalls: [],
    toolCalls: [],
    firstGrounding: null,
    finalGrounding: null,
    fallbackUsed: false,
    markupLeaked: false,
    costYen: null,
  };
}

export function recordedComplete(model: ModelClient, record: TurnRecord): Complete {
  return async (request) => {
    const response = await model.complete(request);
    record.modelCalls.push({
      ms: response.ms,
      promptTokens: response.usage?.promptTokens ?? null,
      completionTokens: response.usage?.completionTokens ?? null,
      finishReason: response.finishReason,
    });
    return response;
  };
}

export function groundingRecord(check: GroundingResult): GroundingRecord {
  const unmatched = check.pass ? [] : check.unmatched.map((issue) => issue.raw);
  return { pass: check.pass, unmatched, markup: check.markup };
}

/** Prompt and completion tokens of every model call in the turn. */
export function turnTokens(record: TurnRecord): number {
  return record.modelCalls.reduce(
    (sum, call) => sum + (call.promptTokens ?? 0) + (call.completionTokens ?? 0),
    0,
  );
}

export function turnCostYen(record: TurnRecord, limits: TurnLimits): number | null {
  if (limits.prices === null) return null;
  let prompt = 0;
  let completion = 0;
  for (const call of record.modelCalls) {
    prompt += call.promptTokens ?? 0;
    completion += call.completionTokens ?? 0;
  }
  const yen =
    (prompt * limits.prices.inputYenPerMtok + completion * limits.prices.outputYenPerMtok) /
    1_000_000;
  return Math.round(yen * 100) / 100;
}
