import type { GroundingFailure } from "@tokyo/shared";

import type { GroundingIssue } from "./grounding.js";
import { TOOL_MARKUP } from "./reply-safety.js";

/** What the cards already show; the last resort when there is nothing else to say. */
export const EMPTY_REPLY = "The cards show the details.";

const SENTENCE_END = /(?<=[.!?。！？])\s*/;
// A comma inside a number ("¥85,000") has no space after it, so it never splits.
const CLAUSE_END = /(?<=[,;]\s+)|(?<=[，、；])/;
const TRAILING_PUNCTUATION = /[\s,;，、；]+$/;
const LEADING_CONJUNCTION = /^(?:and|but|while|so|or|though|whereas)\s+/i;

/** Cuts from the first tool-call marker to the end; `flagged` says one was found. */
export function sanitizeReply(text: string): { text: string; flagged: boolean } {
  const at = text.search(TOOL_MARKUP);
  if (at === -1) return { text: text.trim(), flagged: false };
  return { text: text.slice(0, at).trim(), flagged: true };
}

export function correctionMessage(unmatched: readonly GroundingIssue[]): string {
  return (
    `Your reply contains figures or claims that are not in this turn's tool results: ${unmatched.map((f) => f.raw).join(", ")}. ` +
    "Rewrite the reply using only figures, area names and comparisons copied exactly from the tool results, or leave them out. " +
    // Earlier tool calls are still in the history, so without this the model answers with another call written as text.
    "No tools are available for this rewrite: answer in plain text for the person only, with no tool calls or function syntax."
  );
}

export function toFailures(text: string, unmatched: readonly GroundingIssue[]): GroundingFailure[] {
  return unmatched.map((issue) => ({
    figure: issue.raw,
    context: sentenceAround(text, issue.raw),
  }));
}

function sentenceAround(text: string, raw: string): string {
  const sentences = text.split(SENTENCE_END);
  return (sentences.find((s) => s.normalize("NFKC").includes(raw)) ?? raw).trim();
}

/**
 * Drops only the clauses carrying unmatched figures or claims; the cards still
 * show. A sentence loses its failing clauses, not the whole sentence.
 */
export function dropClauses(text: string, unmatched: readonly GroundingIssue[]): string {
  // Figures are found in the NFKC form of the reply, so compare in that form:
  // full-width "￥８５，０００" in the text is "¥85,000" in the issue's raw.
  const bad = (s: string) => {
    const normalized = s.normalize("NFKC").toLowerCase();
    return unmatched.some((issue) => normalized.includes(issue.raw.toLowerCase()));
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

/** Repairs what a dropped clause leaves behind: a doubled full stop, an unpaired bold marker. */
function tidy(line: string): string {
  const fixed = line.replace(/(?<!\.)\.\.(?!\.)/g, ".");
  return (fixed.match(/\*\*/g) ?? []).length % 2 === 1 ? fixed.replaceAll("**", "") : fixed;
}
