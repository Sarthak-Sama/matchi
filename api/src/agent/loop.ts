// One turn: build context, call the model, run tools, auto-recommend after a
// state change, check grounding (one retry), then emit state and done.
import type {
  AgentStateView,
  AgentStreamEvent,
  GroundingFailure,
  NextQuestion,
} from "@tokyo/shared";

import type { AgentLimits } from "../config.js";
import { buildView } from "../routes/agent-direct.js";
import type { TurnErrorCode } from "./errors.js";
import { TOOL_FAILED_MESSAGE, TURN_ERROR_MESSAGES, classifyTurnError } from "./errors.js";
import type { Figure } from "./grounding.js";
import type { GroundingResult } from "./grounding.js";
import { TOOL_MARKUP, checkGrounding, hasToolMarkup, knownAreaNames, systemPromptLeak } from "./grounding.js";
import type {
  ChatMessage,
  ModelClient,
  ModelRequest,
  ModelResponse,
  ModelToolCall,
} from "./model-client.js";
import { buildContextMessages } from "./prompt.js";
import type { AgentSession } from "./session.js";
import type { AgentTools, ToolContext, ToolResult } from "./tools.js";
import { MUTATING_TOOLS, toPercent } from "./tools.js";

export const MAX_TOOL_CALLS_PER_TURN = 6;
/** Including the one grounding retry: up to 6 tool-phase calls plus 1 retry. */
export const MAX_MODEL_CALLS_PER_TURN = 7;
export const MAX_TURNS_PER_SESSION = 40;
// E14 measured 25-54k tokens per turn at p95 and about 27k on average, so 40 turns fit in the session cap.
export const MAX_TOKENS_PER_TURN = 80_000;
export const MAX_TOKENS_PER_SESSION = 1_200_000;

export interface TurnLimits {
  maxTokensPerTurn: number;
  maxTokensPerSession: number;
  /** Yen per million tokens; the turn's cost is recorded only when both are set. */
  yenPerMtokInput?: number;
  yenPerMtokOutput?: number;
}

export function turnLimitsFrom(limits: AgentLimits): TurnLimits {
  return {
    maxTokensPerTurn: limits.AGENT_MAX_TOKENS_PER_TURN ?? MAX_TOKENS_PER_TURN,
    maxTokensPerSession: limits.AGENT_MAX_TOKENS_PER_SESSION ?? MAX_TOKENS_PER_SESSION,
    ...(limits.AGENT_YEN_PER_MTOK_INPUT !== undefined ? { yenPerMtokInput: limits.AGENT_YEN_PER_MTOK_INPUT } : {}),
    ...(limits.AGENT_YEN_PER_MTOK_OUTPUT !== undefined ? { yenPerMtokOutput: limits.AGENT_YEN_PER_MTOK_OUTPUT } : {}),
  };
}

const DEFAULT_LIMITS: TurnLimits = {
  maxTokensPerTurn: MAX_TOKENS_PER_TURN,
  maxTokensPerSession: MAX_TOKENS_PER_SESSION,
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
  /** The figures no tool result backed. */
  unmatched: string[];
  /** The reply carried tool-call markup. */
  markup: boolean;
}

/** `ok`, or the code of the error event the turn ended on. */
export type TurnOutcome = "ok" | "TURN_LIMIT" | "SESSION_TOKEN_LIMIT" | TurnErrorCode;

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
  if (limits.yenPerMtokInput === undefined || limits.yenPerMtokOutput === undefined) return null;
  const { prompt, completion } = tokensOf(record);
  const yen = (prompt * limits.yenPerMtokInput + completion * limits.yenPerMtokOutput) / 1_000_000;
  return Math.round(yen * 100) / 100;
}

/** The stored assistant reply for a turn id answered earlier, if any. */
export function findReplay(turns: AgentSession["turns"], turnId: string | undefined): string | undefined {
  if (turnId === undefined) return undefined;
  const at = turns.findIndex((t) => t.role === "user" && t.turnId === turnId);
  const reply = at === -1 ? undefined : turns[at + 1];
  return reply?.role === "assistant" ? reply.content : undefined;
}

function sentenceAround(text: string, raw: string): string {
  const sentences = text.split(/(?<=[.!?。！？])\s*/);
  return (sentences.find((s) => s.normalize("NFKC").includes(raw)) ?? raw).trim();
}

function toFailures(text: string, unmatched: readonly Figure[]): GroundingFailure[] {
  return unmatched.map((f) => ({ figure: f.raw, context: sentenceAround(text, f.raw) }));
}

const SENTENCE_END = /(?<=[.!?。！？])\s*/;
// A comma inside a number ("¥85,000") has no space after it, so it never splits.
const CLAUSE_END = /(?<=[,;]\s+)|(?<=[，、；])/;
const TRAILING_PUNCTUATION = /[\s,;，、；]+$/;
const LEADING_CONJUNCTION = /^(?:and|but|while|so|or|though|whereas)\s+/i;

/** One sentence without the clauses that carry an unmatched figure; "" when nothing is left. */
function dropClausesIn(sentence: string, bad: (s: string) => boolean): string {
  if (!bad(sentence)) return sentence;
  const clauses = sentence.split(CLAUSE_END);
  const kept = clauses.filter((c) => !bad(c));
  if (kept.length === 0) return "";
  const end = /[.!?。！？]$/.exec(sentence.trim())?.[0] ?? "";
  let joined = kept.join("").replace(TRAILING_PUNCTUATION, "");
  if (kept[0] !== clauses[0]) {
    joined = joined.replace(LEADING_CONJUNCTION, "");
    joined = joined.charAt(0).toUpperCase() + joined.slice(1);
  }
  return joined + end;
}

/**
 * Second miss: drop only the clauses carrying unmatched figures or claims; the
 * cards still show. A sentence loses its failing clauses, not the whole sentence.
 */
function dropClauses(text: string, unmatched: readonly Figure[]): string {
  // Figures are found in the NFKC form of the reply, so compare in that form:
  // full-width "￥８５，０００" in the text is "¥85,000" in f.raw.
  const bad = (s: string) => {
    const normalized = s.normalize("NFKC").toLowerCase();
    return unmatched.some((f) => normalized.includes(f.raw.toLowerCase()));
  };
  // Line by line so Markdown structure survives: a table row or list item with
  // an unmatched figure goes whole; prose lines lose only those clauses.
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(?:\||[-*•]\s|\d+[.)]\s)/.test(line)) return bad(line) ? null : line;
      const kept = line
        .split(SENTENCE_END)
        .map((s) => dropClausesIn(s, bad))
        .filter((s) => s !== "")
        .join(" ");
      return line.trim() !== "" && kept.trim() === "" ? null : tidy(kept);
    })
    .filter((line): line is string => line !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Repairs what a dropped clause leaves behind: a doubled full stop, an unpaired bold marker. */
function tidy(line: string): string {
  const fixed = line.replace(/(?<!\.)\.\.(?!\.)/g, ".");
  return (fixed.match(/\*\*/g) ?? []).length % 2 === 1 ? fixed.replaceAll("**", "") : fixed;
}

/** Last resort when even the fallback has nothing left to say; the cards carry the answer. */
const EMPTY_REPLY = "The cards show the details.";

function correctionMessage(unmatched: readonly Figure[]): string {
  return (
    `Your reply contains figures or claims that are not in this turn's tool results: ${unmatched.map((f) => f.raw).join(", ")}. ` +
    "Rewrite the reply using only figures, area names and comparisons copied exactly from the tool results, or leave them out. " +
    // Earlier tool calls are still in the history, so without this the model answers with another call written as text.
    "No tools are available for this rewrite: answer in plain text for the person only, with no tool calls or function syntax."
  );
}

/** Cuts from the first tool-call marker to the end; `flagged` says one was found. */
export function sanitizeReply(text: string): { text: string; flagged: boolean } {
  const at = text.search(TOOL_MARKUP);
  if (at === -1) return { text: text.trim(), flagged: false };
  return { text: text.slice(0, at).trim(), flagged: true };
}

/** Stored assistant turns that still carry markup (sessions polluted earlier) are left out of context. */
const cleanTurns = (turns: AgentSession["turns"]): AgentSession["turns"] =>
  turns.filter((t) => !(t.role === "assistant" && hasToolMarkup(t.content)));

function areaName(ctx: ToolContext, view: AgentStateView, id: string): string | null {
  const item = view.recommendation?.shortlist.find((s) => s.localityId === id);
  if (item) return item.nameEn ?? item.nameJa;
  const index = ctx.features.areaIndex.get(id);
  const area = index === undefined ? undefined : ctx.features.areas[index];
  return area ? (area.name_en ?? area.name_ja) : null;
}

function questionSentence(q: NextQuestion, ctx: ToolContext, view: AgentStateView): string | null {
  if (q.kind === "profile_fact") {
    return {
      anchor: "Where will you travel to most often?",
      trips_per_week: "How many days a week do you make that trip?",
      layout: "What layout are you looking for?",
      budget: "What is your monthly budget?",
    }[q.missing];
  }
  if (q.kind === "pair") {
    const a = areaName(ctx, view, q.a);
    const b = areaName(ctx, view, q.b);
    return a !== null && b !== null ? `Which would you prefer, ${a} or ${b}?` : null;
  }
  if (q.kind === "time_tradeoff") {
    return `Would you pay ¥${q.yen.toLocaleString("en-US")} more a month to save ${q.minutes} minutes each way?`;
  }
  // clarify_conflict names no area set yet; it is handled like a non-area question.
  if (q.kind === "clarify_conflict") return null;
  const names = q.set.map((id) => areaName(ctx, view, id)).filter((n): n is string => n !== null);
  return names.length > 0 ? `Which of these appeals to you most: ${names.join(", ")}?` : null;
}

/**
 * Built only from the current state view, so its one figure (the top area's
 * chance of being best, as a whole percent like the tools round it) is in the
 * state the page shows. `figures` is what grounding must be allowed to see.
 */
export function fallbackReply(
  view: AgentStateView,
  ctx: ToolContext,
): { text: string; figures: unknown[] } {
  const rec = view.recommendation;
  const top = rec?.shortlist[0];
  const parts: string[] = [];
  const figures: unknown[] = [];
  if (top) {
    const percent = toPercent(top.pBest);
    figures.push({ chance_best_percent: percent });
    parts.push(
      `${top.nameEn ?? top.nameJa} is the strongest match so far, with a ${String(percent)}% chance it's your best fit.`,
    );
  }
  const question = rec?.nextQuestion ? questionSentence(rec.nextQuestion, ctx, view) : null;
  // The trade-off question quotes its own figures, so grounding must see them.
  if (rec?.nextQuestion?.kind === "time_tradeoff") {
    figures.push({ yen: rec.nextQuestion.yen, minutes: rec.nextQuestion.minutes });
  }
  parts.push(question ?? "The cards show the details.");
  return { text: parts.join(" "), figures };
}

const groundingRecord = (check: GroundingResult): GroundingRecord =>
  check.pass
    ? { pass: true, unmatched: [], markup: check.markup }
    : { pass: false, unmatched: check.unmatched.map((f) => f.raw), markup: check.markup };

/** Never throws: a failure becomes an `error` event, and `done` is always last. Returns what the turn did. */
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
    if ((session.tokensUsed ?? 0) >= limits.maxTokensPerSession) {
      record.outcome = "SESSION_TOKEN_LIMIT";
      emit({
        type: "error",
        code: "SESSION_TOKEN_LIMIT",
        message: "This session has used all its allowance; start a new one.",
      });
      return record;
    }
    const userTurns = session.turns.filter((t) => t.role === "user").length;
    if (userTurns >= MAX_TURNS_PER_SESSION) {
      record.outcome = "TURN_LIMIT";
      emit({
        type: "error",
        code: "TURN_LIMIT",
        message: `This session has reached ${String(MAX_TURNS_PER_SESSION)} turns; start a new one.`,
      });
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
    /** Tool executions this turn, harness recommends included. */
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
        // The model gets the full error (it needs it to fix its call); the page gets the code only.
        result: result.ok ? result.result : { code: result.error.code, message: TOOL_FAILED_MESSAGE },
      });
      if (result.ok) toolResults.push(result.result);
      return result;
    };

    // Calls run in the order the model wrote them, except that a run of
    // read-only calls goes concurrently: a mutating call is a barrier, so a
    // later read still sees its change. Results keep the call order.
    const runRound = async (calls: readonly ModelToolCall[]): Promise<ToolResult[]> => {
      const results: ToolResult[] = [];
      for (let i = 0; i < calls.length; ) {
        let end = i + 1;
        if (!MUTATING_TOOLS.has(calls[i]!.name)) {
          while (end < calls.length && !MUTATING_TOOLS.has(calls[end]!.name)) end++;
        }
        results.push(...(await Promise.all(calls.slice(i, end).map((call) => runOne(call)))));
        i = end;
      }
      return results;
    };

    // Tool phase: up to MAX - 1 model calls, keeping one for the grounding retry.
    // Tools are always offered. If the last tool-phase call still asks for tools,
    // or the turn has used its token cap, they are not run and the turn ends on
    // the fallback reply.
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
        if (modelCalls >= MAX_MODEL_CALLS_PER_TURN - 1 || turnTokens(record) >= limits.maxTokensPerTurn) {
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
        const results = await runRound(response.toolCalls);
        for (const [i, call] of response.toolCalls.entries()) {
          const result = results[i]!;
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
      // Before any tool ran, keep the plain error path; after, answer from the state.
      if (ran === 0) throw err;
      failed = true;
    }

    const profile = () => session.engine.snapshot().profile;
    const after: AgentStateView = buildView(session.engine);
    const fallback = fallbackReply(after, ctx);
    let extraFigures: unknown[] = [];
    const useFallback = (): string => {
      record.fallbackUsed = true;
      extraFigures = fallback.figures;
      return fallback.text;
    };

    let text: string;
    if (failed || exhausted) {
      text = useFallback();
    } else {
      const clean = sanitizeReply(finalText ?? "");
      record.markupLeaked ||= clean.flagged;
      text = clean.flagged || clean.text === "" ? useFallback() : clean.text;
    }
    const knownAreas = knownAreaNames(ctx.features.areas);
    // Areas on the shortlist or named in the person's evidence (a liked area, a dislike) may be named again.
    const shortlist = [
      ...(after.recommendation?.shortlist.map((s) => s.localityId) ?? []),
      ...after.evidence.flatMap((e) => ("area" in e && typeof e.area === "string" ? [e.area] : [])),
    ];
    const systemPrompt = messages[0]?.role === "system" ? messages[0].content : undefined;
    const ground = (reply: string): GroundingResult =>
      checkGrounding({
        ...(systemPrompt === undefined ? {} : { systemPrompt }),
        reply,
        toolResults: [...toolResults, ...extraFigures],
        profile: profile(),
        knownAreas,
        shortlist,
        userMessage: input.message,
      });
    let checkedText = text;
    let check = ground(text);
    record.firstGrounding = groundingRecord(check);
    record.markupLeaked ||= check.markup;
    if (!check.pass && extraFigures.length === 0) {
      if (modelCalls < MAX_MODEL_CALLS_PER_TURN) {
        modelCalls++;
        messages.push(
          { role: "assistant", content: text },
          { role: "user", content: correctionMessage(check.unmatched) },
        );
        let retryText: string | null = null;
        try {
          const retry = await model.complete({
            messages,
            ...(input.signal ? { signal: input.signal } : {}),
          });
          const clean = sanitizeReply(retry.text);
          record.markupLeaked ||= clean.flagged;
          retryText = clean.flagged || clean.text === "" ? null : clean.text;
        } catch (err) {
          if (ran === 0) throw err;
        }
        text = retryText ?? useFallback();
        checkedText = text;
        check = ground(text);
      }
    }
    if (!check.pass) {
      text = dropClauses(text, check.unmatched);
      // A leak split across clauses can survive the cut; nothing of it may be sent.
      if (systemPrompt !== undefined && systemPromptLeak(text, systemPrompt) !== null) text = "";
      if (text === "") {
        // Never store or send an empty reply: the state-built fallback, checked again.
        if (extraFigures.length === 0) {
          text = useFallback();
          checkedText = text;
          check = ground(text);
          if (!check.pass) text = dropClauses(text, check.unmatched);
        }
        if (text === "") {
          text = EMPTY_REPLY;
          checkedText = text;
          check = { pass: true, markup: false };
        }
      }
    }
    record.finalGrounding = groundingRecord(check);
    record.markupLeaked ||= check.markup;

    // The state went out right after the last change; a turn that changed nothing still ends with one.
    if (!stateSent) emit({ type: "state", state: after });
    // One text event and one grounding event, both final: no figure reaches the page unchecked.
    if (text !== "") emit({ type: "text", delta: text });
    emit({
      type: "grounding",
      pass: check.pass,
      failures: check.pass ? [] : toFailures(checkedText, check.unmatched),
    });

    session.turns.push(
      { role: "user", content: input.message, ...(input.turnId !== undefined ? { turnId: input.turnId } : {}) },
      { role: "assistant", content: text },
    );
  } catch (err) {
    const code = classifyTurnError(err);
    record.outcome = code;
    input.onError?.(err);
    emit({ type: "error", code, message: TURN_ERROR_MESSAGES[code] });
  } finally {
    session.tokensUsed = (session.tokensUsed ?? 0) + turnTokens(record);
    record.costYen = costYen(record, limits);
    record.ms = Date.now() - startedAt;
    emit({ type: "done" });
  }
  return record;
}
