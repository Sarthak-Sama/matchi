// One turn: build context, call the model, run tools, auto-recommend after a
// state change, check grounding (one retry), then emit state and done.
import {
  SESSION_TOKEN_LIMIT_MESSAGE,
  TURN_ERROR_MESSAGES,
  classifyTurnError,
  turnLimitMessage,
} from "./errors.js";
import { finalizeReply } from "./finalize-reply.js";
import type { ChatMessage } from "./model-client.js";
import { buildContextMessages } from "./prompt.js";
import { toFailures } from "./reply-repair.js";
import { hasToolMarkup } from "./reply-safety.js";
import type { AgentSession } from "./session.js";
import { buildView } from "./state-view.js";
import { runToolPhase } from "./tool-phase.js";
import {
  DEFAULT_LIMITS,
  MAX_TURNS_PER_SESSION,
  groundingRecord,
  newTurnRecord,
  recordedComplete,
  turnCostYen,
  turnTokens,
} from "./turn.js";
import type { RunTurnInput, Turn, TurnRecord } from "./turn.js";

/** The stored assistant reply for a turn id answered earlier, if any. */
export function findReplay(
  turns: AgentSession["turns"],
  turnId: string | undefined,
): string | undefined {
  if (turnId === undefined) return undefined;
  const at = turns.findIndex((t) => t.role === "user" && t.turnId === turnId);
  const reply = at === -1 ? undefined : turns[at + 1];
  return reply?.role === "assistant" ? reply.content : undefined;
}

/** Stored assistant turns that still carry markup (sessions polluted earlier) are left out of context. */
function cleanTurns(turns: AgentSession["turns"]): AgentSession["turns"] {
  return turns.filter((t) => !(t.role === "assistant" && hasToolMarkup(t.content)));
}

function contextMessages(input: RunTurnInput): ChatMessage[] {
  const { session, queryAreasEnabled } = input.toolContext;
  return buildContextMessages({
    view: buildView(session.engine),
    questionsAsked: session.engine.snapshot().questionsAsked,
    turns: cleanTurns(session.turns),
    message: input.message,
    columnComments: input.columnComments,
    queryAreasEnabled,
  });
}

/** Never throws: a failure becomes an `error` event, and `done` is always last. Returns what the turn did. */
export async function runTurn(input: RunTurnInput): Promise<TurnRecord> {
  const { emit } = input;
  const session = input.toolContext.session;
  const limits = input.limits ?? DEFAULT_LIMITS;
  const startedAt = Date.now();
  const record = newTurnRecord(input.traceId);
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

    const turn: Turn = {
      input,
      record,
      messages: contextMessages(input),
      complete: recordedComplete(input.model, record),
      limits,
    };
    const phase = await runToolPhase(turn);
    const view = buildView(session.engine);
    const reply = await finalizeReply(turn, phase, view);
    record.finalGrounding = groundingRecord(reply.check);
    record.markupLeaked ||= reply.check.markup;

    // A turn that changed nothing still ends with a state event.
    if (!phase.stateSent) emit({ type: "state", state: view });
    // One text event and one grounding event, both final: no figure reaches the page unchecked.
    if (reply.text !== "") emit({ type: "text", delta: reply.text });
    emit({
      type: "grounding",
      pass: reply.check.pass,
      failures: reply.check.pass ? [] : toFailures(reply.checkedText, reply.check.unmatched),
    });

    session.turns.push(
      { role: "user", content: input.message, turnId: input.turnId },
      { role: "assistant", content: reply.text },
    );
  } catch (err) {
    const code = classifyTurnError(err);
    record.outcome = code;
    input.onError?.(err);
    emit({ type: "error", code, message: TURN_ERROR_MESSAGES[code] });
  } finally {
    session.tokensUsed += turnTokens(record);
    record.costYen = turnCostYen(record, limits);
    record.ms = Date.now() - startedAt;
    emit({ type: "done" });
  }
  return record;
}
