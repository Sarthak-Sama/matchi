import type { AgentStateView, AgentStreamEvent } from "@tokyo/shared";

import type { AgentLimits } from "../config.js";
import { buildView } from "../routes/agent-direct.js";
import type { TurnErrorCode } from "./errors.js";
import {
  SESSION_TOKEN_LIMIT_MESSAGE,
  TOOL_FAILED_MESSAGE,
  TURN_ERROR_MESSAGES,
  classifyTurnError,
  turnLimitMessage,
} from "./errors.js";
import type { GroundingResult } from "./grounding.js";
import { checkGrounding, hasToolMarkup, knownAreaNames } from "./grounding.js";
import type {
  ChatMessage,
  ModelClient,
  ModelRequest,
  ModelResponse,
  ModelToolCall,
} from "./model-client.js";
import { buildContextMessages } from "./prompt.js";
import {
  correctionMessage,
  fallbackReply,
  sanitizeReply,
  settleReply,
  toFailures,
} from "./reply-guard.js";
import type { ChatTurn } from "./session.js";
import type { ToolResult } from "./tool-result.js";
import type { AgentTools, ToolContext } from "./tools.js";
import { MUTATING_TOOLS } from "./tools.js";

export const MAX_TOOL_CALLS_PER_TURN = 6;
export const MAX_MODEL_CALLS_PER_TURN = 7;
export const MAX_TURNS_PER_SESSION = 40;
// Turns use 25-54k tokens at p95 and about 27k on average, so 40 turns fit in the session cap.
export const MAX_TOKENS_PER_TURN = 80_000;
export const MAX_TOKENS_PER_SESSION = 1_200_000;

export interface TurnLimits {
  maxTokensPerTurn: number;
  maxTokensPerSession: number;
  /** Yen per million tokens; the turn's cost is recorded only when both are set. */
  prices: { inputYenPerMtok: number; outputYenPerMtok: number } | null;
}

export function turnLimitsFrom(limits: AgentLimits): TurnLimits {
  const input = limits.AGENT_YEN_PER_MTOK_INPUT;
  const output = limits.AGENT_YEN_PER_MTOK_OUTPUT;
  let prices: TurnLimits["prices"] = null;
  if (input !== undefined && output !== undefined) {
    prices = { inputYenPerMtok: input, outputYenPerMtok: output };
  }
  return {
    maxTokensPerTurn: limits.AGENT_MAX_TOKENS_PER_TURN ?? MAX_TOKENS_PER_TURN,
    maxTokensPerSession: limits.AGENT_MAX_TOKENS_PER_SESSION ?? MAX_TOKENS_PER_SESSION,
    prices,
  };
}

const DEFAULT_LIMITS: TurnLimits = {
  maxTokensPerTurn: MAX_TOKENS_PER_TURN,
  maxTokensPerSession: MAX_TOKENS_PER_SESSION,
  prices: null,
};

export interface ModelCallRecord {
  ms: number;
  promptTokens: number | null;
  completionTokens: number | null;
  finishReason: string | null;
}

export interface ToolCallRecord {
  name: string;
  ok: boolean;
  ms: number;
}

export interface GroundingRecord {
  pass: boolean;
  unmatched: string[];
  markup: boolean;
}

export type TurnOutcome = "ok" | "TURN_LIMIT" | "SESSION_TOKEN_LIMIT" | TurnErrorCode;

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
  onError?: (err: unknown) => void;
  turnId?: string;
  onMutated?: () => Promise<void>;
  /** Token caps and prices; defaults to the caps above with no prices. */
  limits?: TurnLimits;
}

function tokensOf(record: TurnRecord): { prompt: number; completion: number } {
  let prompt = 0;
  let completion = 0;
  for (const call of record.modelCalls) {
    prompt += call.promptTokens ?? 0;
    completion += call.completionTokens ?? 0;
  }
  return { prompt, completion };
}

/** Prompt and completion tokens of every model call in the turn. */
export function turnTokens(record: TurnRecord): number {
  const { prompt, completion } = tokensOf(record);
  return prompt + completion;
}

function costYen(record: TurnRecord, limits: TurnLimits): number | null {
  if (limits.prices === null) return null;
  const { prompt, completion } = tokensOf(record);
  const yen =
    (prompt * limits.prices.inputYenPerMtok + completion * limits.prices.outputYenPerMtok) /
    1_000_000;
  return Math.round(yen * 100) / 100;
}

export function findReplay(
  turns: readonly ChatTurn[],
  turnId: string | undefined,
): string | undefined {
  if (turnId === undefined) return undefined;
  const at = turns.findIndex((t) => t.role === "user" && t.turnId === turnId);
  const reply = at === -1 ? undefined : turns[at + 1];
  return reply?.role === "assistant" ? reply.content : undefined;
}

const cleanTurns = (turns: readonly ChatTurn[]): ChatTurn[] =>
  turns.filter((t) => !(t.role === "assistant" && hasToolMarkup(t.content)));

/** A run of read-only calls goes together; a mutating call is its own batch, so a later read sees its change. */
function batchCalls(calls: readonly ModelToolCall[]): ModelToolCall[][] {
  const batches: ModelToolCall[][] = [];
  let readOnlyRun: ModelToolCall[] | null = null;
  for (const call of calls) {
    if (MUTATING_TOOLS.has(call.name)) {
      batches.push([call]);
      readOnlyRun = null;
    } else if (readOnlyRun === null) {
      readOnlyRun = [call];
      batches.push(readOnlyRun);
    } else {
      readOnlyRun.push(call);
    }
  }
  return batches;
}

const groundingRecord = (check: GroundingResult): GroundingRecord =>
  check.pass
    ? { pass: true, unmatched: [], markup: check.markup }
    : { pass: false, unmatched: check.unmatched.map((u) => u.raw), markup: check.markup };

export async function runTurn(input: RunTurnInput): Promise<TurnRecord> {
  const { emit, toolContext: ctx, tools } = input;
  const session = ctx.session;
  const limits = input.limits ?? DEFAULT_LIMITS;
  const startedAt = Date.now();
  const record: TurnRecord = {
    traceId: input.traceId,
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
  const model = {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const response = await input.model.complete(request);
      record.modelCalls.push({
        ms: response.ms,
        promptTokens: response.usage?.promptTokens ?? null,
        completionTokens: response.usage?.completionTokens ?? null,
        finishReason: response.finishReason,
      });
      return response;
    },
  };
  try {
    const replay = findReplay(session.turns, input.turnId);
    if (replay !== undefined) {
      record.replayed = true;
      if (replay !== "") emit({ type: "text", delta: replay });
      emit({ type: "state", state: buildView(session.engine) });
      return record;
    }
    if (session.tokensUsed >= limits.maxTokensPerSession) {
      record.outcome = "SESSION_TOKEN_LIMIT";
      emit({ type: "error", code: "SESSION_TOKEN_LIMIT", message: SESSION_TOKEN_LIMIT_MESSAGE });
      return record;
    }
    const userTurns = session.turns.filter((t) => t.role === "user").length;
    if (userTurns >= MAX_TURNS_PER_SESSION) {
      record.outcome = "TURN_LIMIT";
      emit({ type: "error", code: "TURN_LIMIT", message: turnLimitMessage(MAX_TURNS_PER_SESSION) });
      return record;
    }

    const before = buildView(session.engine);
    const snapshot = session.engine.snapshot();
    const messages: ChatMessage[] = buildContextMessages({
      view: before,
      questionsAsked: snapshot.questionsAsked,
      turns: cleanTurns(session.turns),
      message: input.message,
      columnComments: input.columnComments,
      queryAreasEnabled: ctx.queryAreasEnabled,
    });

    const toolResults: unknown[] = [];
    let toolCallsUsed = 0;
    let modelCalls = 0;
    let autoId = 0;
    let finalText: string | null = null;
    let ran = 0;
    let stateSent = false;

    const runOne = async (call: ModelToolCall, harness = false): Promise<ToolResult> => {
      let parsedInput: unknown = call.arguments;
      try {
        parsedInput = JSON.parse(call.arguments);
      } catch {
        // Passed through raw; the tool reports invalid_input.
      }
      ran++;
      emit({ type: "tool_call", id: call.id, name: call.name, input: parsedInput });
      const toolStartedAt = Date.now();
      let result: ToolResult;
      if (!harness && toolCallsUsed >= MAX_TOOL_CALLS_PER_TURN) {
        result = {
          ok: false,
          error: {
            code: "budget_exceeded",
            message: `At most ${String(MAX_TOOL_CALLS_PER_TURN)} tool calls per turn; answer now.`,
          },
        };
      } else {
        if (!harness) toolCallsUsed++;
        result = await tools.run(call.name, call.arguments, ctx);
      }
      record.toolCalls.push({ name: call.name, ok: result.ok, ms: Date.now() - toolStartedAt });
      emit({
        type: "tool_result",
        id: call.id,
        name: call.name,
        ok: result.ok,
        result: result.ok
          ? result.result
          : { code: result.error.code, message: TOOL_FAILED_MESSAGE },
      });
      if (result.ok) toolResults.push(result.result);
      return result;
    };

    const runRound = async (calls: readonly ModelToolCall[]) => {
      const executed: { call: ModelToolCall; result: ToolResult }[] = [];
      for (const batch of batchCalls(calls)) {
        const results = await Promise.all(
          batch.map(async (call) => ({ call, result: await runOne(call) })),
        );
        executed.push(...results);
      }
      return executed;
    };

    let failed = false;
    let exhausted = false;
    try {
      while (finalText === null && modelCalls < MAX_MODEL_CALLS_PER_TURN - 1) {
        modelCalls++;
        const response = await model.complete({
          messages,
          tools: tools.specs,
          ...(input.signal ? { signal: input.signal } : {}),
        });
        if (response.toolCalls.length === 0) {
          finalText = response.text;
          break;
        }
        if (
          modelCalls >= MAX_MODEL_CALLS_PER_TURN - 1 ||
          turnTokens(record) >= limits.maxTokensPerTurn
        ) {
          exhausted = true;
          break;
        }

        const assistant: ChatMessage & { role: "assistant" } = {
          role: "assistant",
          content: response.text === "" ? null : response.text,
          tool_calls: [...response.toolCalls],
        };
        const toolMessages: ChatMessage[] = [];
        let stale = false;
        let mutated = false;
        for (const { call, result } of await runRound(response.toolCalls)) {
          if (result.ok && MUTATING_TOOLS.has(call.name)) {
            stale = true;
            mutated = true;
          }
          if (result.ok && call.name === "recommend") stale = false;
          toolMessages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result),
          });
        }
        if (stale) {
          // A changed belief with a stale shortlist must never reach the page.
          const call: ModelToolCall = {
            id: `harness_recommend_${String(++autoId)}`,
            name: "recommend",
            arguments: "{}",
          };
          const result = await runOne(call, true);
          assistant.tool_calls!.push(call);
          toolMessages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result),
          });
        }
        // The cards can update while the model is still writing; only the prose waits for grounding.
        if (mutated) {
          emit({ type: "state", state: buildView(session.engine) });
          stateSent = true;
          await input.onMutated?.();
        }
        messages.push(assistant, ...toolMessages);
      }
    } catch (err) {
      if (ran === 0) throw err;
      failed = true;
    }

    const after: AgentStateView = buildView(session.engine);
    const knownAreas = knownAreaNames(ctx.features.areas);
    const shortlist = [
      ...(after.recommendation?.shortlist.map((s) => s.localityId) ?? []),
      ...after.evidence.flatMap((e) => ("area" in e && typeof e.area === "string" ? [e.area] : [])),
    ];
    const [systemMessage] = messages;
    const systemPrompt = systemMessage?.role === "system" ? systemMessage.content : "";
    const ground = (reply: string, extraFigures: readonly unknown[]): GroundingResult =>
      checkGrounding({
        systemPrompt,
        reply,
        toolResults: [...toolResults, ...extraFigures],
        profile: session.engine.snapshot().profile,
        knownAreas,
        shortlist,
        userMessage: input.message,
      });

    let draft: string | null = null;
    if (!failed && !exhausted) {
      const clean = sanitizeReply(finalText ?? "");
      record.markupLeaked ||= clean.flagged;
      draft = clean.flagged || clean.text === "" ? null : clean.text;
    }

    const rewrite =
      modelCalls < MAX_MODEL_CALLS_PER_TURN
        ? async (
            text: string,
            unmatched: Parameters<typeof correctionMessage>[0],
          ): Promise<string | null> => {
            modelCalls++;
            messages.push(
              { role: "assistant", content: text },
              { role: "user", content: correctionMessage(unmatched) },
            );
            try {
              const retry = await model.complete({
                messages,
                ...(input.signal ? { signal: input.signal } : {}),
              });
              const clean = sanitizeReply(retry.text);
              record.markupLeaked ||= clean.flagged;
              return clean.flagged || clean.text === "" ? null : clean.text;
            } catch (err) {
              if (ran === 0) throw err;
              return null;
            }
          }
        : undefined;

    const settled = await settleReply({
      draft,
      fallback: fallbackReply(after, ctx),
      ground,
      systemPrompt,
      rewrite,
    });
    const { text, checkedText, check } = settled;
    record.fallbackUsed ||= settled.fallbackUsed;
    record.firstGrounding = groundingRecord(settled.firstCheck);
    record.finalGrounding = groundingRecord(check);
    record.markupLeaked ||= settled.firstCheck.markup || check.markup;

    if (!stateSent) emit({ type: "state", state: after });
    if (text !== "") emit({ type: "text", delta: text });
    emit({
      type: "grounding",
      pass: check.pass,
      failures: check.pass ? [] : toFailures(checkedText, check.unmatched),
    });

    session.turns.push(
      {
        role: "user",
        content: input.message,
        ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      },
      { role: "assistant", content: text },
    );
  } catch (err) {
    const code = classifyTurnError(err);
    record.outcome = code;
    input.onError?.(err);
    emit({ type: "error", code, message: TURN_ERROR_MESSAGES[code] });
  } finally {
    session.tokensUsed += turnTokens(record);
    record.costYen = costYen(record, limits);
    record.ms = Date.now() - startedAt;
    emit({ type: "done" });
  }
  return record;
}
