import { TOOL_FAILED_MESSAGE } from "./errors.js";
import type { ChatMessage, ModelResponse, ModelToolCall } from "./model-client.js";
import { buildView } from "./state-view.js";
import type { ToolResult } from "./tool-types.js";
import { MUTATING_TOOLS } from "./tools.js";
import { MAX_MODEL_CALLS_PER_TURN, MAX_TOOL_CALLS_PER_TURN, turnTokens } from "./turn.js";
import type { Turn } from "./turn.js";

/** One model call is kept back for the grounding retry. */
const TOOL_PHASE_MODEL_CALLS = MAX_MODEL_CALLS_PER_TURN - 1;

export interface ToolPhase {
  /** The reply of the model call that asked for no tools. */
  finalText: string | null;
  /** A model call failed after tools had run. */
  failed: boolean;
  /** The last model call allowed still asked for tools; they were not run. */
  exhausted: boolean;
  /** The state event already went out after a change. */
  stateSent: boolean;
  toolResults: unknown[];
  /** Budgeted tool calls made so far; the harness's own recommend is not counted. */
  callsUsed: number;
  harnessCalls: number;
}

/** Tools are always offered; the phase ends when the model answers in text. */
export async function runToolPhase(turn: Turn): Promise<ToolPhase> {
  const { input, messages } = turn;
  const phase: ToolPhase = {
    finalText: null,
    failed: false,
    exhausted: false,
    stateSent: false,
    toolResults: [],
    callsUsed: 0,
    harnessCalls: 0,
  };
  let modelCalls = 0;
  try {
    while (modelCalls < TOOL_PHASE_MODEL_CALLS) {
      modelCalls++;
      const response = await turn.complete({
        messages,
        tools: input.tools.specs,
        signal: input.signal,
      });
      if (response.toolCalls.length === 0) {
        phase.finalText = response.text;
        break;
      }
      if (
        modelCalls >= TOOL_PHASE_MODEL_CALLS ||
        turnTokens(turn.record) >= turn.limits.maxTokensPerTurn
      ) {
        phase.exhausted = true;
        break;
      }
      await runToolRound(turn, phase, response);
    }
  } catch (err) {
    // Before any tool ran, keep the plain error path; after, answer from the state.
    if (turn.record.toolCalls.length === 0) throw err;
    phase.failed = true;
  }
  return phase;
}

async function runToolRound(turn: Turn, phase: ToolPhase, response: ModelResponse): Promise<void> {
  const { input, messages } = turn;
  const calls = response.toolCalls;
  const assistantCalls = [...calls];
  const assistant: ChatMessage = {
    role: "assistant",
    content: response.text === "" ? null : response.text,
    tool_calls: assistantCalls,
  };
  const results: ToolResult[] = [];
  for (const batch of batchCalls(calls)) {
    results.push(...(await Promise.all(batch.map((call) => runModelCall(turn, phase, call)))));
  }
  const toolMessages = calls.map((call, i) => toolMessage(call, results[i]!));
  const { changed, stale } = stateChange(calls, results);
  if (stale) {
    // A changed belief with a stale shortlist must never reach the page.
    const call: ModelToolCall = {
      id: `harness_recommend_${String(++phase.harnessCalls)}`,
      name: "recommend",
      arguments: "{}",
    };
    const result = await runHarnessRecommend(turn, phase, call);
    assistantCalls.push(call);
    toolMessages.push(toolMessage(call, result));
  }
  // The cards can update while the model is still writing; only the prose waits for grounding.
  if (changed) {
    input.emit({ type: "state", state: buildView(input.toolContext.session.engine) });
    phase.stateSent = true;
    await input.onMutated?.();
  }
  messages.push(assistant, ...toolMessages);
}

// Calls keep the order the model wrote them. A run of read-only calls is one
// concurrent batch; a mutating call is a batch of its own, so a later read sees its change.
function batchCalls(calls: readonly ModelToolCall[]): ModelToolCall[][] {
  const batches: ModelToolCall[][] = [];
  for (const call of calls) {
    const last = batches[batches.length - 1];
    if (
      last !== undefined &&
      !MUTATING_TOOLS.has(call.name) &&
      !MUTATING_TOOLS.has(last[0]!.name)
    ) {
      last.push(call);
    } else {
      batches.push([call]);
    }
  }
  return batches;
}

/** `changed`: a mutating call succeeded. `stale`: and no recommend succeeded after it. */
function stateChange(
  calls: readonly ModelToolCall[],
  results: readonly ToolResult[],
): { changed: boolean; stale: boolean } {
  let changed = false;
  let stale = false;
  for (const [i, call] of calls.entries()) {
    if (!results[i]!.ok) continue;
    if (MUTATING_TOOLS.has(call.name)) {
      changed = true;
      stale = true;
    }
    if (call.name === "recommend") stale = false;
  }
  return { changed, stale };
}

function toolMessage(call: ModelToolCall, result: ToolResult): ChatMessage {
  return { role: "tool", tool_call_id: call.id, content: JSON.stringify(result) };
}

async function runModelCall(
  turn: Turn,
  phase: ToolPhase,
  call: ModelToolCall,
): Promise<ToolResult> {
  const startedAt = startCall(turn, call);
  let result: ToolResult;
  if (phase.callsUsed >= MAX_TOOL_CALLS_PER_TURN) {
    result = {
      ok: false,
      error: {
        code: "budget_exceeded",
        message: `At most ${String(MAX_TOOL_CALLS_PER_TURN)} tool calls per turn; answer now.`,
      },
    };
  } else {
    phase.callsUsed++;
    result = await turn.input.tools.run(call.name, call.arguments, turn.input.toolContext);
  }
  return finishCall(turn, phase, call, result, startedAt);
}

async function runHarnessRecommend(
  turn: Turn,
  phase: ToolPhase,
  call: ModelToolCall,
): Promise<ToolResult> {
  const startedAt = startCall(turn, call);
  const result = await turn.input.tools.run(call.name, call.arguments, turn.input.toolContext);
  return finishCall(turn, phase, call, result, startedAt);
}

function startCall(turn: Turn, call: ModelToolCall): number {
  let input: unknown = call.arguments;
  try {
    input = JSON.parse(call.arguments);
  } catch {
    // Passed through raw; the tool reports invalid_input.
  }
  turn.input.emit({ type: "tool_call", id: call.id, name: call.name, input });
  return Date.now();
}

function finishCall(
  turn: Turn,
  phase: ToolPhase,
  call: ModelToolCall,
  result: ToolResult,
  startedAt: number,
): ToolResult {
  turn.record.toolCalls.push({ name: call.name, ok: result.ok, ms: Date.now() - startedAt });
  turn.input.emit({
    type: "tool_result",
    id: call.id,
    name: call.name,
    ok: result.ok,
    result: result.ok ? result.result : { code: result.error.code, message: TOOL_FAILED_MESSAGE },
  });
  if (result.ok) phase.toolResults.push(result.result);
  return result;
}
