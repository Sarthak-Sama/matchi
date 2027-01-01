import { TOOL_FAILED_MESSAGE } from "./errors.js";
import type { ChatMessage, ModelResponse, ModelToolCall } from "./model-client.js";
import { buildSessionView } from "./state-view.js";
import type { ToolContext, ToolResult } from "./tool-types.js";
import { MUTATING_TOOLS } from "./tools.js";
import { MAX_MODEL_CALLS_PER_TURN, MAX_TOOL_CALLS_PER_TURN, turnTokens } from "./turn.js";
import type { Turn } from "./turn.js";

const TOOL_PHASE_MODEL_CALLS = MAX_MODEL_CALLS_PER_TURN - 1;

const BUDGET_EXCEEDED: ToolResult = {
  ok: false,
  error: {
    code: "budget_exceeded",
    message: `At most ${String(MAX_TOOL_CALLS_PER_TURN)} tool calls per turn; answer now.`,
  },
};

export interface ToolPhase {
  finalText: string | null;
  failed: boolean;
  exhausted: boolean;
  stateSent: boolean;
  toolResults: unknown[];
  callsUsed: number;
  harnessCalls: number;
}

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
      const outOfBudget =
        modelCalls >= TOOL_PHASE_MODEL_CALLS ||
        turnTokens(turn.record) >= turn.limits.maxTokensPerTurn;
      if (outOfBudget) {
        phase.exhausted = true;
        break;
      }
      await runToolRound(turn, phase, response);
    }
  } catch (err) {
    const noToolRan = turn.record.toolCalls.length === 0;
    if (noToolRan) throw err;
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
  const { session, homes, onError } = input.toolContext;
  const isAboutHomes = homes !== undefined && session.engine.snapshot().mode === "homes";
  const ranking = isAboutHomes ? "search_homes" : "recommend";
  const { changed, stale } = stateChange(calls, results, ranking);
  if (stale) {
    const call: ModelToolCall = {
      id: `harness_${ranking}_${String(++phase.harnessCalls)}`,
      name: ranking,
      arguments: "{}",
    };
    const result = await runHarnessCall(turn, phase, call);
    assistantCalls.push(call);
    toolMessages.push(toolMessage(call, result));
  }
  // The cards can update while the model is still writing; only the prose waits for grounding.
  if (changed) {
    turn.meanwhile = async () => {
      input.emit({ type: "state", state: await buildSessionView(session, homes, onError) });
      phase.stateSent = true;
      await input.onMutated?.();
    };
  }
  messages.push(assistant, ...toolMessages);
}

// A mutating call is a batch of its own, so a later read sees its change.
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

function stateChange(
  calls: readonly ModelToolCall[],
  results: readonly ToolResult[],
  ranking: string,
): { changed: boolean; stale: boolean } {
  let changed = false;
  let stale = false;
  for (const [i, call] of calls.entries()) {
    if (!results[i]!.ok) continue;
    if (MUTATING_TOOLS.has(call.name)) {
      changed = true;
      stale = true;
    }
    if (call.name === ranking) stale = false;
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
  if (phase.callsUsed >= MAX_TOOL_CALLS_PER_TURN) {
    return finishCall(turn, phase, call, BUDGET_EXCEEDED, startedAt);
  }
  phase.callsUsed++;
  const result = await turn.input.tools.run(call.name, call.arguments, contextOf(turn));
  return finishCall(turn, phase, call, result, startedAt);
}

// The tools check what the model says the person said against their own words.
const contextOf = ({ input }: Turn): ToolContext => ({
  ...input.toolContext,
  message: input.message,
});

async function runHarnessCall(
  turn: Turn,
  phase: ToolPhase,
  call: ModelToolCall,
): Promise<ToolResult> {
  const startedAt = startCall(turn, call);
  const result = await turn.input.tools.run(call.name, call.arguments, contextOf(turn));
  return finishCall(turn, phase, call, result, startedAt);
}

function parseOrRaw(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function startCall(turn: Turn, call: ModelToolCall): number {
  const input = parseOrRaw(call.arguments);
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
