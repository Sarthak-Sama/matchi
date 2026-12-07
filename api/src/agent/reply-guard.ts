import type { AgentStateView, GroundingFailure, NextQuestion } from "@tokyo/shared";

import type { GroundingResult, Unmatched } from "./grounding.js";
import { TOOL_MARKUP, systemPromptLeak } from "./grounding.js";
import { toPercent } from "./rounding.js";
import type { ToolContext } from "./tools.js";

const SENTENCE_END = /(?<=[.!?。！？])\s*/;
// A comma inside a number ("¥85,000") has no space after it, so it never splits.
const CLAUSE_END = /(?<=[,;]\s+)|(?<=[，、；])/;
const TRAILING_PUNCTUATION = /[\s,;，、；]+$/;
const LEADING_CONJUNCTION = /^(?:and|but|while|so|or|though|whereas)\s+/i;

const EMPTY_REPLY = "The cards show the details.";

export interface FallbackReply {
  text: string;
  figures: unknown[];
}

export interface SettledReply {
  text: string;
  checkedText: string;
  check: GroundingResult;
  firstCheck: GroundingResult;
  fallbackUsed: boolean;
}

export interface SettleInput {
  draft: string | null;
  fallback: FallbackReply;
  ground: (reply: string, extraFigures: readonly unknown[]) => GroundingResult;
  systemPrompt: string;
  rewrite: ((draft: string, unmatched: readonly Unmatched[]) => Promise<string | null>) | undefined;
}

export function sanitizeReply(text: string): { text: string; flagged: boolean } {
  const at = text.search(TOOL_MARKUP);
  if (at === -1) return { text: text.trim(), flagged: false };
  return { text: text.slice(0, at).trim(), flagged: true };
}

function sentenceAround(text: string, raw: string): string {
  const sentences = text.split(/(?<=[.!?。！？])\s*/);
  return (sentences.find((s) => s.normalize("NFKC").includes(raw)) ?? raw).trim();
}

export function toFailures(text: string, unmatched: readonly Unmatched[]): GroundingFailure[] {
  return unmatched.map((u) => ({ figure: u.raw, context: sentenceAround(text, u.raw) }));
}

export function correctionMessage(unmatched: readonly Unmatched[]): string {
  return (
    `Your reply contains figures or claims that are not in this turn's tool results: ${unmatched.map((u) => u.raw).join(", ")}. ` +
    "Rewrite the reply using only figures, area names and comparisons copied exactly from the tool results, or leave them out. " +
    // Earlier tool calls are still in the history, so without this the model answers with another call written as text.
    "No tools are available for this rewrite: answer in plain text for the person only, with no tool calls or function syntax."
  );
}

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

function tidy(line: string): string {
  const fixed = line.replace(/(?<!\.)\.\.(?!\.)/g, ".");
  return (fixed.match(/\*\*/g) ?? []).length % 2 === 1 ? fixed.replaceAll("**", "") : fixed;
}

function dropClauses(text: string, unmatched: readonly Unmatched[]): string {
  const bad = (s: string) => {
    const normalized = s.normalize("NFKC").toLowerCase();
    return unmatched.some((u) => normalized.includes(u.raw.toLowerCase()));
  };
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
  if (q.kind === "clarify_conflict") return null;
  const names = q.set.map((id) => areaName(ctx, view, id)).filter((n): n is string => n !== null);
  return names.length > 0 ? `Which of these appeals to you most: ${names.join(", ")}?` : null;
}

function areaName(ctx: ToolContext, view: AgentStateView, id: string): string | null {
  const item = view.recommendation?.shortlist.find((s) => s.localityId === id);
  if (item) return item.nameEn ?? item.nameJa;
  const index = ctx.features.areaIndex.get(id);
  const area = index === undefined ? undefined : ctx.features.areas[index];
  return area ? (area.name_en ?? area.name_ja) : null;
}

export function fallbackReply(view: AgentStateView, ctx: ToolContext): FallbackReply {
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
  if (rec?.nextQuestion?.kind === "time_tradeoff") {
    figures.push({ yen: rec.nextQuestion.yen, minutes: rec.nextQuestion.minutes });
  }
  parts.push(question ?? EMPTY_REPLY);
  return { text: parts.join(" "), figures };
}

export async function settleReply(input: SettleInput): Promise<SettledReply> {
  const { fallback, ground, systemPrompt } = input;
  let fallbackUsed = false;
  let extraFigures: unknown[] = [];
  const useFallback = (): string => {
    fallbackUsed = true;
    extraFigures = fallback.figures;
    return fallback.text;
  };
  const accept = (text: string) => ({ text, checkedText: text, check: ground(text, extraFigures) });

  let reply = accept(input.draft ?? useFallback());
  const firstCheck = reply.check;

  if (!reply.check.pass && extraFigures.length === 0 && input.rewrite !== undefined) {
    const rewritten = await input.rewrite(reply.text, reply.check.unmatched);
    reply = accept(rewritten ?? useFallback());
  }

  if (!reply.check.pass) {
    let text = dropClauses(reply.text, reply.check.unmatched);
    if (systemPromptLeak(text, systemPrompt) !== null) text = "";
    reply = { ...reply, text };
  }

  if (reply.text === "" && extraFigures.length === 0) {
    const fromState = accept(useFallback());
    reply = fromState.check.pass
      ? fromState
      : { ...fromState, text: dropClauses(fromState.text, fromState.check.unmatched) };
  }
  if (reply.text === "") {
    reply = { text: EMPTY_REPLY, checkedText: EMPTY_REPLY, check: { pass: true, markup: false } };
  }
  return { ...reply, firstCheck, fallbackUsed };
}
