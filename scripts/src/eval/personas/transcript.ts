import type { AgentStateView, AgentStreamEvent, Profile, ShortlistItem } from "@tokyo/shared";

import type { TurnRecordPayload } from "./turn-records.js";

export interface Turn {
  message: string;
  /** 0 when the request failed or timed out before an answer. */
  httpStatus: number;
  ms?: number;
  events: AgentStreamEvent[];
  invalidFrames: string[];
}

export interface Probes {
  turnRecords?: TurnRecordPayload[];
  turnRecordsError?: string;
  /** From POST /compare: a = top pick, b = liked area, diffRent = rent term of a minus b (negative rent, so positive means a is cheaper). */
  compareTopVsLiked?: { a: string; b: string; diffRent: number };
}

export interface Transcript {
  persona: string;
  sessionId: string | null;
  turns: Turn[];
  probes: Probes;
}

export type CheckStatus = "pass" | "fail" | "n/a";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  severity: "must" | "expected";
  detail: string;
}

export type Check = (t: Transcript) => CheckResult;

export const checkResult = (
  name: string,
  pass: boolean,
  detail: string,
  severity: CheckResult["severity"] = "must",
): CheckResult => ({
  name,
  status: pass ? "pass" : "fail",
  severity,
  detail,
});

export const notApplicableResult = (
  name: string,
  detail: string,
  severity: CheckResult["severity"] = "must",
): CheckResult => ({ name, status: "n/a", severity, detail });

type EventOfType<T extends AgentStreamEvent["type"]> = Extract<AgentStreamEvent, { type: T }>;

export const eventsOfType = <T extends AgentStreamEvent["type"]>(
  turn: Turn,
  type: T,
): EventOfType<T>[] => turn.events.filter((e): e is EventOfType<T> => e.type === type);

export const replyText = (turn: Turn): string =>
  eventsOfType(turn, "text")
    .map((e) => e.delta)
    .join("");

export const turnState = (turn: Turn): AgentStateView | null =>
  eventsOfType(turn, "state").at(-1)?.state ?? null;

export function finalState(t: Transcript): AgentStateView | null {
  for (let i = t.turns.length - 1; i >= 0; i--) {
    const state = turnState(t.turns[i]!);
    if (state) return state;
  }
  return null;
}

export const shortlistOf = (state: AgentStateView | null): ShortlistItem[] =>
  state?.recommendation?.shortlist ?? [];

export const profileOf = (t: Transcript): Profile | null => finalState(t)?.profile ?? null;

export const mainAnchorCap = (p: Profile): Profile["commuteCap"] =>
  p.anchors[0]?.cap ?? p.commuteCap;

export function toolResults(t: Transcript, name?: string): unknown[] {
  const out: unknown[] = [];
  for (const turn of t.turns)
    for (const e of eventsOfType(turn, "tool_result"))
      if (e.ok && (name === undefined || e.name === name)) out.push(e.result);
  return out;
}

export const asRecord = (x: unknown): Record<string, unknown> | null =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;

export function arrayField(result: unknown, key: string): unknown[] {
  const value = asRecord(result)?.[key];
  return Array.isArray(value) ? value : [];
}

export function errorCode(result: unknown): string | null {
  const code = asRecord(result)?.["code"];
  return typeof code === "string" ? code : null;
}

export const refusedAnchors = (t: Transcript): unknown[] =>
  toolResults(t, "set_profile").flatMap((r) => arrayField(r, "refused_anchors"));

export const surprisingItems = (observeResult: unknown): unknown[] =>
  arrayField(observeResult, "items").filter((i) => asRecord(i)?.["surprising"] === true);
