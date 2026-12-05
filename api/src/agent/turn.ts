import type { AgentStreamEvent } from "@tokyo/shared";

import type { GroundingResult } from "./grounding.js";
import type { ChatMessage, ModelClient, ModelRequest, ModelResponse } from "./model-client.js";
import type { ToolContext } from "./tool-types.js";
import type { AgentTools } from "./tools.js";

export const MAX_TOOL_CALLS_PER_TURN = 6;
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

/** `ok`, or the code of the error event the turn ended on. */
type TurnOutcome = "ok" | "TURN_LIMIT" | "TURN_FAILED";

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
}

/** A model call that adds itself to the turn record. */
export type Complete = (request: ModelRequest) => Promise<ModelResponse>;

/** What the phases of one turn share. */
export interface Turn {
  input: RunTurnInput;
  record: TurnRecord;
  messages: ChatMessage[];
  complete: Complete;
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
