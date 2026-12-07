import { readJson, readText, removeKey, writeJson, writeText } from "./storage";
import type { AgentStateView, LoggedEvidence, Profile, ShortlistItem } from "./types";

const SESSION_KEY = "matchi.agent.session";
const HIDDEN_KEY = "matchi.agent.hidden";
const PINNED_KEY = "matchi.agent.pinned";
const BRIEF_KEY = "matchi.agent.brief";

export interface StoredBrief {
  profile: Profile | null;
  evidence: LoggedEvidence[];
}

export function briefOf(view: AgentStateView): StoredBrief {
  return { profile: view.profile ?? null, evidence: view.evidence };
}

export function savedSessionId(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("s");
  return fromUrl || readText(SESSION_KEY);
}

export function rememberSession(id: string): void {
  writeText(SESSION_KEY, id);
  const url = new URL(window.location.href);
  url.searchParams.set("s", id);
  window.history.replaceState(window.history.state, "", url);
}

function readList<T>(key: string, sessionId: string): T[] {
  const list = readJson<T[]>(`${key}.${sessionId}`);
  return Array.isArray(list) ? list : [];
}

export const readHidden = (sessionId: string) => readList<string>(HIDDEN_KEY, sessionId);
export const readPinned = (sessionId: string) => readList<ShortlistItem>(PINNED_KEY, sessionId);

export function writeHidden(sessionId: string, ids: string[]): void {
  writeJson(`${HIDDEN_KEY}.${sessionId}`, ids);
}

export function writePinned(sessionId: string, items: ShortlistItem[]): void {
  writeJson(`${PINNED_KEY}.${sessionId}`, items);
}

export const readBrief = (sessionId: string) => readJson<StoredBrief>(`${BRIEF_KEY}.${sessionId}`);

export function writeBrief(sessionId: string, brief: StoredBrief): void {
  writeJson(`${BRIEF_KEY}.${sessionId}`, brief);
}

export function forgetBrief(sessionId: string): void {
  removeKey(`${BRIEF_KEY}.${sessionId}`);
}

export function forgetSession(sessionId: string): void {
  for (const key of [BRIEF_KEY, HIDDEN_KEY, PINNED_KEY]) removeKey(`${key}.${sessionId}`);
  if (readText(SESSION_KEY) === sessionId) removeKey(SESSION_KEY);
}
