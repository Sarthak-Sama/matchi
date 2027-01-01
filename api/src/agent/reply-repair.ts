import type { GroundingFailure } from "@tokyo/shared";

import type { GroundingIssue } from "./grounding.js";
import { TOOL_MARKUP } from "./reply-safety.js";

export const EMPTY_REPLY = "The cards show the details.";

// Closing bold marks belong to the sentence they end.
// "16.4" holds no end of a sentence.
const SENTENCE_END = /(?<=[.!?](?:\*\*)?)(?!\*\*)\s+|(?<=[。！？](?:\*\*)?)(?!\*\*)\s*/;
const CLAUSE_END = /(?<=[,;]\s+)|(?<=[，、；])/;
const TRAILING_PUNCTUATION = /[\s,;，、；]+$/;
const LEADING_CONJUNCTION = /^(?:and|but|while|so|or|though|whereas)\s+/i;

export function sanitizeReply(text: string): { text: string; flagged: boolean } {
  const at = text.search(TOOL_MARKUP);
  if (at === -1) return { text: text.trim(), flagged: false };
  return { text: text.slice(0, at).trim(), flagged: true };
}

const issueWords = (issue: GroundingIssue): string =>
  "why" in issue && issue.why !== undefined ? `"${issue.raw}" (${issue.why})` : issue.raw;

export function correctionMessage(unmatched: readonly GroundingIssue[]): string {
  return (
    `Your reply contains figures or claims that are not in this turn's tool results: ${unmatched.map(issueWords).join(", ")}. ` +
    "Rewrite the reply using only figures, area names and comparisons copied exactly from the tool results, or leave them out. " +
    // Earlier tool calls are still in the history: without this the model answers with another call written as text.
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

const STRUCTURED_LINE = /^\s*(?:\||[-*•]\s|\d+[.)]\s)/;

function dropFromLine(line: string, bad: (text: string) => boolean): string | null {
  if (STRUCTURED_LINE.test(line)) return bad(line) ? null : line;
  const kept = line
    .split(SENTENCE_END)
    .map((s) => dropClausesIn(s, bad))
    .filter((s) => s !== "")
    .join(" ");
  if (line.trim() !== "" && kept.trim() === "") return null;
  return tidy(kept);
}

export function dropClauses(text: string, unmatched: readonly GroundingIssue[]): string {
  // Figures are found in the NFKC form of the reply, so compare in that form: full-width "￥８５，０００" is "¥85,000" in raw.
  const bad = (s: string) => {
    const normalized = s.normalize("NFKC").toLowerCase();
    return unmatched.some((issue) => normalized.includes(issue.raw.toLowerCase()));
  };
  return text
    .split("\n")
    .map((line) => dropFromLine(line, bad))
    .filter((line): line is string => line !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function dropClausesIn(sentence: string, bad: (s: string) => boolean): string {
  if (!bad(sentence)) return sentence;
  const clauses = sentence.split(CLAUSE_END);
  const kept = clauses.filter((c) => !bad(c));
  if (kept.length === 0) return "";
  // The last clause, when kept, still carries the sentence's mark.
  const isEndKept = kept.at(-1) === clauses.at(-1);
  const end = isEndKept ? "" : (/[.!?。！？]$/.exec(sentence.trim())?.[0] ?? "");
  let joined = kept.join("").replace(TRAILING_PUNCTUATION, "");
  if (kept[0] !== clauses[0]) {
    joined = joined.replace(LEADING_CONJUNCTION, "");
    joined = joined.charAt(0).toUpperCase() + joined.slice(1);
  }
  return joined + end;
}

function tidy(line: string): string {
  return (line.match(/\*\*/g) ?? []).length % 2 === 1 ? line.replaceAll("**", "") : line;
}
