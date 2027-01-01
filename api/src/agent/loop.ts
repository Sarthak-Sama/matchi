import type { AgentStateView } from "@tokyo/shared";

import {
  SESSION_TOKEN_LIMIT_MESSAGE,
  TURN_ERROR_MESSAGES,
  classifyTurnError,
  turnLimitMessage,
} from "./errors.js";
import { finalizeReply } from "./finalize-reply.js";
import { withHomeNotes } from "./home-notes.js";
import type { ChatMessage } from "./model-client.js";
import { buildContextMessages } from "./prompt.js";
import { toFailures } from "./reply-repair.js";
import { hasToolMarkup } from "./reply-safety.js";
import type { AgentSession } from "./session.js";
import { buildContextView, buildSessionView, pickIds } from "./state-view.js";
import { runToolPhase } from "./tool-phase.js";
import {
  DEFAULT_LIMITS,
  MAX_TURNS_PER_SESSION,
  completeFor,
  groundingRecord,
  newTurnRecord,
  turnCostYen,
  turnTokens,
} from "./turn.js";
import type { RunTurnInput, Turn, TurnRecord } from "./turn.js";

export function findReplay(
  turns: AgentSession["turns"],
  turnId: string | undefined,
): string | undefined {
  if (turnId === undefined) return undefined;
  const at = turns.findIndex((t) => t.role === "user" && t.turnId === turnId);
  const reply = at === -1 ? undefined : turns[at + 1];
  return reply?.role === "assistant" ? reply.content : undefined;
}

function cleanTurns(turns: AgentSession["turns"]): AgentSession["turns"] {
  return turns.filter((t) => !(t.role === "assistant" && hasToolMarkup(t.content)));
}

function viewNow({ toolContext }: RunTurnInput): Promise<AgentStateView> {
  return buildSessionView(toolContext.session, toolContext.homes, toolContext.onError);
}

async function contextMessages(input: RunTurnInput): Promise<ChatMessage[]> {
  const { session, queryAreasEnabled, homes, onError } = input.toolContext;
  return buildContextMessages({
    view: await buildContextView(session, homes, onError),
    homesEnabled: homes !== undefined,
    questionsAsked: session.engine.snapshot().questionsAsked,
    turns: cleanTurns(session.turns),
    message: input.message,
    columnComments: input.columnComments,
    queryAreasEnabled,
    planNote: input.planNote,
  });
}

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
      emit({ type: "state", state: await viewNow(input) });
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

    const messages = await contextMessages(input);
    session.told = undefined;
    const parts = { input, record, messages, meanwhile: null, limits };
    const turn: Turn = Object.assign(parts, { complete: completeFor(parts) });
    const phase = await runToolPhase(turn);
    const view = await viewNow(input);
    const reply = await finalizeReply(turn, phase, view);
    if (view.homes) session.told = pickIds(view.homes);
    const text = withHomeNotes(reply.text, view, phase.toolResults, session.turns);
    record.finalGrounding = groundingRecord(reply.check);
    record.markupLeaked ||= reply.check.markup;

    if (!phase.stateSent) emit({ type: "state", state: view });
    if (text !== "") emit({ type: "text", delta: text });
    emit({
      type: "grounding",
      pass: reply.check.pass,
      failures: reply.check.pass ? [] : toFailures(reply.checkedText, reply.check.unmatched),
    });

    session.turns.push(
      { role: "user", content: input.message, turnId: input.turnId },
      { role: "assistant", content: text },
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
