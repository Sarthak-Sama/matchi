import type { AgentStreamEvent } from "@tokyo/shared";

import type { AgentLimits } from "../config.js";
import type { TurnErrorCode } from "./errors.js";
import type { GroundingResult } from "./grounding.js";
import type { ChatMessage, ModelClient, ModelRequest, ModelResponse } from "./model-client.js";
import type { ToolContext } from "./tool-types.js";
import type { AgentTools } from "./tools.js";

export const MAX_TOOL_CALLS_PER_TURN = 6;
export const MAX_TURNS_PER_SESSION = 40;
const MAX_TOKENS_PER_TURN = 80_000;
const MAX_TOKENS_PER_SESSION = 1_200_000;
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
  unmatched: string[];
  markup: boolean;
}

export interface TurnLimits {
  maxTokensPerTurn: number;
  maxTokensPerSession: number;
  prices: { inputYenPerMtok: number; outputYenPerMtok: number } | null;
}

export const DEFAULT_LIMITS: TurnLimits = {
  maxTokensPerTurn: MAX_TOKENS_PER_TURN,
  maxTokensPerSession: MAX_TOKENS_PER_SESSION,
  prices: null,
};

export function turnLimitsFrom(limits: AgentLimits): TurnLimits {
  const inputYenPerMtok = limits.AGENT_YEN_PER_MTOK_INPUT;
  const outputYenPerMtok = limits.AGENT_YEN_PER_MTOK_OUTPUT;
  const hasPrices = inputYenPerMtok !== undefined && outputYenPerMtok !== undefined;
  return {
    maxTokensPerTurn: limits.AGENT_MAX_TOKENS_PER_TURN ?? MAX_TOKENS_PER_TURN,
    maxTokensPerSession: limits.AGENT_MAX_TOKENS_PER_SESSION ?? MAX_TOKENS_PER_SESSION,
    prices: hasPrices ? { inputYenPerMtok, outputYenPerMtok } : null,
  };
}

type TurnOutcome = "ok" | "TURN_LIMIT" | "SESSION_TOKEN_LIMIT" | TurnErrorCode;

export interface TurnRecord {
  traceId: string;
  ms: number;
  replayed: boolean;
  outcome: TurnOutcome;
  modelCalls: ModelCallRecord[];
  toolCalls: ToolCallRecord[];
  firstGrounding: GroundingRecord | null;
  finalGrounding: GroundingRecord | null;
  fallbackUsed: boolean;
  markupLeaked: boolean;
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
  onError?: (err: unknown) => void;
  turnId?: string;
  onMutated?: () => Promise<void>;
  planNote?: string;
  limits?: TurnLimits;
  waitForModel?: WaitForModel;
}

// Asks the model, does what is left to do meanwhile, and gives back the answer.
export type WaitForModel = <T>(
  ask: () => Promise<T>,
  meanwhile: (() => Promise<void>) | null,
) => Promise<T>;

export type Complete = (request: ModelRequest) => Promise<ModelResponse>;

export interface Turn {
  input: RunTurnInput;
  record: TurnRecord;
  messages: ChatMessage[];
  complete: Complete;
  // Work the model's next answer does not depend on.
  meanwhile: (() => Promise<void>) | null;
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

const doBoth: WaitForModel = async (ask, meanwhile) => {
  const answer = ask();
  // Until it is awaited below, a failure would count as nobody's.
  answer.catch(() => undefined);
  await meanwhile?.();
  return answer;
};

export function completeFor(turn: Pick<Turn, "input" | "record" | "meanwhile">): Complete {
  const { input, record } = turn;
  const { model, waitForModel = doBoth } = input;
  return async (request) => {
    const { meanwhile } = turn;
    turn.meanwhile = null;
    const response = await waitForModel(() => model.complete(request), meanwhile);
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
  return Math.round(yen * 10_000) / 10_000;
}
