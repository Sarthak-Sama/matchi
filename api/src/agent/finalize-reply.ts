import type { AgentStateView } from "@tokyo/shared";

import { fallbackReply } from "./fallback-reply.js";
import { checkGrounding, knownAreaNames } from "./grounding.js";
import type { GroundingIssue, GroundingResult } from "./grounding.js";
import { EMPTY_REPLY, correctionMessage, dropClauses, sanitizeReply } from "./reply-repair.js";
import { systemPromptLeak } from "./reply-safety.js";
import type { ToolPhase } from "./tool-phase.js";
import { groundingRecord } from "./turn.js";
import type { Turn } from "./turn.js";

/** Reply text, with the extra figures grounding must accept for it (the fallback quotes its own). */
interface Reply {
  text: string;
  figures: unknown[];
}

export interface FinalReply {
  text: string;
  /** The text `check` ran on; `text` is that with failing clauses cut. */
  checkedText: string;
  check: GroundingResult;
}

/**
 * Ground the model's reply, ask once for a rewrite if it fails, then cut what
 * still fails, then fall back to a reply built from the state. A fallback that
 * quotes its own figures is not retried or re-asked.
 */
export async function finalizeReply(
  turn: Turn,
  phase: ToolPhase,
  view: AgentStateView,
): Promise<FinalReply> {
  const { record } = turn;
  const systemPrompt = turn.messages[0]?.role === "system" ? turn.messages[0].content : undefined;
  const ground = groundingCheck(turn, phase, view, systemPrompt);
  const fallback = fallbackReply(view, turn.input.toolContext);
  const useFallback = (): Reply => {
    record.fallbackUsed = true;
    return fallback;
  };

  let reply = firstReply(turn, phase, useFallback);
  let check = ground(reply);
  record.firstGrounding = groundingRecord(check);
  record.markupLeaked ||= check.markup;
  if (!check.pass && reply.figures.length === 0) {
    reply = await retryReply(turn, reply, check.unmatched, useFallback);
    check = ground(reply);
  }
  if (check.pass) return { text: reply.text, checkedText: reply.text, check };

  const text = dropClauses(reply.text, check.unmatched);
  // A leak split across clauses can survive the cut; nothing of it may be sent.
  const leaks = systemPrompt !== undefined && systemPromptLeak(text, systemPrompt) !== null;
  if (text !== "" && !leaks) return { text, checkedText: reply.text, check };

  // Never store or send an empty reply: the state-built fallback, checked again.
  if (reply.figures.length === 0) {
    const state = useFallback();
    const stateCheck = ground(state);
    const stateText = stateCheck.pass ? state.text : dropClauses(state.text, stateCheck.unmatched);
    if (stateText !== "") return { text: stateText, checkedText: state.text, check: stateCheck };
  }
  return { text: EMPTY_REPLY, checkedText: EMPTY_REPLY, check: { pass: true, markup: false } };
}

function firstReply(turn: Turn, phase: ToolPhase, useFallback: () => Reply): Reply {
  if (phase.failed || phase.exhausted) return useFallback();
  const clean = sanitizeReply(phase.finalText ?? "");
  turn.record.markupLeaked ||= clean.flagged;
  if (clean.flagged || clean.text === "") return useFallback();
  return { text: clean.text, figures: [] };
}

async function retryReply(
  turn: Turn,
  reply: Reply,
  unmatched: readonly GroundingIssue[],
  useFallback: () => Reply,
): Promise<Reply> {
  const { messages, record } = turn;
  messages.push(
    { role: "assistant", content: reply.text },
    { role: "user", content: correctionMessage(unmatched) },
  );
  try {
    const retry = await turn.complete({ messages, signal: turn.input.signal });
    const clean = sanitizeReply(retry.text);
    record.markupLeaked ||= clean.flagged;
    if (!clean.flagged && clean.text !== "") return { text: clean.text, figures: [] };
  } catch (err) {
    if (record.toolCalls.length === 0) throw err;
  }
  return useFallback();
}

function groundingCheck(
  turn: Turn,
  phase: ToolPhase,
  view: AgentStateView,
  systemPrompt: string | undefined,
): (reply: Reply) => GroundingResult {
  const { input } = turn;
  const { features, session } = input.toolContext;
  const knownAreas = knownAreaNames(features.areas);
  // Areas on the shortlist or named in the person's evidence (a liked area, a dislike) may be named again.
  const shortlist = [
    ...(view.recommendation?.shortlist.map((s) => s.localityId) ?? []),
    ...view.evidence.flatMap((e) => ("area" in e && typeof e.area === "string" ? [e.area] : [])),
  ];
  return (reply) =>
    checkGrounding({
      systemPrompt,
      reply: reply.text,
      toolResults: [...phase.toolResults, ...reply.figures],
      profile: session.engine.snapshot().profile,
      knownAreas,
      shortlist,
      userMessage: input.message,
    });
}
