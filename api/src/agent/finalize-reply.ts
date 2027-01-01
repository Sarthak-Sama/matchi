import type { AgentStateView } from "@tokyo/shared";

import { fallbackReply } from "./fallback-reply.js";
import { checkGrounding, knownAreaNames } from "./grounding.js";
import { checkHomeGrounding, saysHomes } from "./grounding-homes.js";
import type { GroundingIssue, GroundingResult } from "./grounding.js";
import { homeHeadline } from "./home-notes.js";
import { EMPTY_REPLY, correctionMessage, dropClauses, sanitizeReply } from "./reply-repair.js";
import { systemPromptLeak } from "./reply-safety.js";
import type { ToolPhase } from "./tool-phase.js";
import { namesOf } from "./tool-format-homes.js";
import { groundingRecord } from "./turn.js";
import type { Turn } from "./turn.js";

const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s/;

interface Reply {
  text: string;
  figures: unknown[];
}

export interface FinalReply {
  text: string;
  checkedText: string;
  check: GroundingResult;
}

export async function finalizeReply(
  turn: Turn,
  phase: ToolPhase,
  view: AgentStateView,
): Promise<FinalReply> {
  const { record } = turn;
  const systemPrompt = turn.messages[0]?.role === "system" ? turn.messages[0].content : undefined;
  const ground = groundingCheck(turn, phase, view, systemPrompt);
  const fallback = fallbackReply(view, turn.input.toolContext, {
    toolResults: phase.toolResults,
    message: turn.input.message,
  });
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

  const cut = dropClauses(reply.text, check.unmatched);
  for (const text of new Set([withOpening(cut, reply.text, view), cut])) {
    // A leak split across clauses can survive the cut; nothing of it may be sent.
    const leaks = systemPrompt !== undefined && systemPromptLeak(text, systemPrompt) !== null;
    // Cutting a home's name can leave its figures beside another home.
    const isSound = view.homes === null || ground({ ...reply, text }).pass;
    if (text !== "" && !leaks && isSound) return { text, checkedText: reply.text, check };
  }

  if (reply.figures.length === 0) {
    const state = useFallback();
    const stateCheck = ground(state);
    const stateText = stateCheck.pass ? state.text : dropClauses(state.text, stateCheck.unmatched);
    if (stateText !== "") return { text: stateText, checkedText: state.text, check: stateCheck };
  }
  return { text: EMPTY_REPLY, checkedText: EMPTY_REPLY, check: { pass: true, markup: false } };
}

// A reply opens with its answer. When part of that was cut, what is left no longer says one.
function withOpening(text: string, written: string, { homes }: AgentStateView): string {
  const plain = (words: string): string => words.replaceAll("**", "").trim();
  const [opening] = plain(written).split(/\n|(?<=[.!?])\s|(?<=[。！？])/);
  if (homes === null || text === "" || plain(text).startsWith(opening!)) return text;
  const headline = homeHeadline(homes, written);
  if (headline === null) return text;
  const [first, ...rest] = text.split("\n");
  const kept = LIST_ITEM.test(first!) ? text : rest.join("\n").trim();
  return `${headline}\n\n${kept}`.trim();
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
  const shortlist = [
    ...(view.recommendation?.shortlist.map((s) => s.localityId) ?? []),
    ...view.evidence.flatMap((e) => ("area" in e && typeof e.area === "string" ? [e.area] : [])),
  ];
  const shownNames = new Map(
    [...namesOf(view.homes?.cards ?? {})].map(([id, { name_en, name_ja }]) => [
      id,
      name_ja === null ? [name_en] : [name_en, name_ja],
    ]),
  );
  return (reply) => {
    const claims = {
      systemPrompt,
      reply: reply.text,
      toolResults: [...phase.toolResults, ...reply.figures],
      profile: session.engine.snapshot().profile,
      knownAreas,
      userMessage: input.message,
    };
    const isAboutHomes =
      input.toolContext.homes !== undefined &&
      (view.mode === "homes" || saysHomes(claims.toolResults));
    return isAboutHomes
      ? checkHomeGrounding({ ...claims, shownNames })
      : checkGrounding({ ...claims, shortlist });
  };
}
