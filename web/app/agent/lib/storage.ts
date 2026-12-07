import type { LoggedEvidence, Profile } from "./types";

const SESSION_KEY = "matchi.agent.session";
const BRIEF_KEY = "matchi.agent.brief";
export const HIDDEN_KEY = "matchi.agent.hidden";
export const PINNED_KEY = "matchi.agent.pinned";

export interface StoredBrief {
  profile: Profile | null;
  evidence: LoggedEvidence[];
}

// Storage may be disabled in private browsing, so every access falls back instead of throwing.
function tryStorage<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function readJson<T>(key: string, fallback: T): T {
  return tryStorage(() => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  }, fallback);
}

function writeJson(key: string, value: unknown): void {
  tryStorage(() => localStorage.setItem(key, JSON.stringify(value)), undefined);
}

/** The shared link's `?s=` wins over the id this browser remembered. */
export function savedSessionId(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("s");
  if (fromUrl) return fromUrl;
  return tryStorage(() => localStorage.getItem(SESSION_KEY), null);
}

export function rememberSession(id: string): void {
  tryStorage(() => localStorage.setItem(SESSION_KEY, id), undefined);
  const url = new URL(window.location.href);
  url.searchParams.set("s", id);
  window.history.replaceState(window.history.state, "", url);
}

export function readSessionList<T>(key: string, sessionId: string): T[] {
  const list = readJson<T[]>(`${key}.${sessionId}`, []);
  return Array.isArray(list) ? list : [];
}

export function writeSessionList(key: string, sessionId: string, list: unknown[]): void {
  writeJson(`${key}.${sessionId}`, list);
}

/** Kept per session so an outdated session (which the server cannot read) can still be forked. */
export function readBrief(sessionId: string): StoredBrief | null {
  return readJson<StoredBrief | null>(`${BRIEF_KEY}.${sessionId}`, null);
}

export function writeBrief(sessionId: string, brief: StoredBrief): void {
  writeJson(`${BRIEF_KEY}.${sessionId}`, brief);
}

export function forgetBrief(sessionId: string): void {
  tryStorage(() => localStorage.removeItem(`${BRIEF_KEY}.${sessionId}`), undefined);
}

export function forgetSession(sessionId: string): void {
  tryStorage(() => {
    for (const key of [BRIEF_KEY, HIDDEN_KEY, PINNED_KEY])
      localStorage.removeItem(`${key}.${sessionId}`);
    if (localStorage.getItem(SESSION_KEY) === sessionId) localStorage.removeItem(SESSION_KEY);
  }, undefined);
}

export function readFlag(key: string): boolean {
  return tryStorage(() => localStorage.getItem(key) === "true", false);
}

export function writeFlag(key: string, value: boolean): void {
  tryStorage(() => localStorage.setItem(key, String(value)), undefined);
}
