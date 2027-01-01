import type { AgentStreamEvent } from "./types";

export type TraceTone = "neutral" | "ok" | "bad";

export interface TraceEntry {
  id: number;
  at: number;
  source: "chat" | "engine";
  kind: string;
  summary: string;
  detail?: unknown;
  tone: TraceTone;
}

let nextId = 1;

export function engineEntry(
  summary: string,
  detail?: unknown,
  tone: TraceTone = "neutral",
): TraceEntry {
  return { id: nextId++, at: Date.now(), source: "engine", kind: "engine", summary, detail, tone };
}

function groundingSummary(event: Extract<AgentStreamEvent, { type: "grounding" }>): string {
  if (event.pass) return "grounding check: pass";
  const count = event.failures.length;
  return `grounding check: FAIL (${count} figure${count === 1 ? "" : "s"} not in a tool result)`;
}

function errorSummary(event: Extract<AgentStreamEvent, { type: "error" }>): string {
  const code = event.code ? ` (${event.code})` : "";
  return `error${code}: ${event.message}`;
}

export function entryFromEvent(event: AgentStreamEvent): TraceEntry | null {
  const base = { id: nextId++, at: Date.now(), source: "chat" as const };
  switch (event.type) {
    case "text":
      return null;
    case "tool_call":
      return {
        ...base,
        kind: "tool_call",
        summary: `call ${event.name}`,
        detail: event.input,
        tone: "neutral",
      };
    case "tool_result":
      return {
        ...base,
        kind: "tool_result",
        summary: `${event.name} ${event.ok ? "returned" : "failed"}`,
        detail: event.result,
        tone: event.ok ? "ok" : "bad",
      };
    case "state":
      return {
        ...base,
        kind: "state",
        summary: `state: ${event.state.evidence.length} evidence, ${event.state.recommendation?.shortlist.length ?? 0} shortlisted`,
        tone: "neutral",
      };
    case "grounding":
      return {
        ...base,
        kind: "grounding",
        summary: groundingSummary(event),
        detail: event.failures.length > 0 ? event.failures : undefined,
        tone: event.pass ? "ok" : "bad",
      };
    case "done":
      return { ...base, kind: "done", summary: "turn done", tone: "neutral" };
    case "error":
      return { ...base, kind: "error", summary: errorSummary(event), tone: "bad" };
  }
}

const MAX_QUERY_LABEL = 40;

const STEP_LABELS = new Map([
  ["set_profile", "Updating your brief…"],
  ["observe", "Noting what you told me…"],
  ["remove_evidence", "Taking that out of your brief…"],
  ["recommend", "Re-ranking areas…"],
  ["why_not", "Checking why that area isn’t on the list…"],
  ["relax", "Testing looser limits…"],
  ["compare", "Comparing the two areas…"],
  ["query_areas", "Searching the area data…"],
  ["search_homes", "Comparing every home that fits…"],
  ["list_homes", "Going through the list…"],
  ["get_home", "Reading that home’s details…"],
  ["compare_homes", "Comparing the two homes…"],
  ["why_not_home", "Checking why that home isn’t on the list…"],
  ["draft_inquiry", "Writing your message…"],
  ["observe_home", "Noting what you told me…"],
  ["grounding", "Checking the figures…"],
]);

function lookupLabel(input: unknown): string {
  const query = (input as { query?: unknown } | null)?.query;
  return typeof query === "string" && query.trim() !== ""
    ? `Looking up ${query.trim().slice(0, MAX_QUERY_LABEL)}…`
    : "Looking up a place…";
}

export function stepLabel(name: string, input?: unknown): string {
  if (name === "lookup") return lookupLabel(input);
  return STEP_LABELS.get(name) ?? "Working on it…";
}
