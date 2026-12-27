import type { LoggedEvidence, Profile } from "./types";

const SESSION_KEY = "matchi.agent.session";
const BEGUN_KEY = "matchi.agent.begun";
const BRIEF_KEY = "matchi.agent.brief";
export const HIDDEN_KEY = "matchi.agent.hidden";
export const PINNED_KEY = "matchi.agent.pinned";

export interface StoredBrief {
  profile: Profile | null;
  evidence: LoggedEvidence[];
}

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

// This browser's own chat, whatever a link says. For a page that adds things to it.
export function ownSessionId(): string | null {
  return tryStorage(() => localStorage.getItem(SESSION_KEY), null);
}

export function savedSessionId(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("s");
  return fromUrl || ownSessionId();
}

export function rememberSession(id: string): void {
  tryStorage(() => localStorage.setItem(SESSION_KEY, id), undefined);
  const url = new URL(window.location.href);
  url.searchParams.set("s", id);
  window.history.replaceState(window.history.state, "", url);
}

// The conversation this browser began, which signing in puts in the account. One opened from
// somebody's link is never marked: taking it would shut out everyone else who has the link.
export function markBegun(id: string): void {
  tryStorage(() => localStorage.setItem(BEGUN_KEY, id), undefined);
}

export function begunSessionId(): string | null {
  return tryStorage(() => localStorage.getItem(BEGUN_KEY), null);
}

export function unmarkBegun(id: string): void {
  if (begunSessionId() === id) {
    tryStorage(() => localStorage.removeItem(BEGUN_KEY), undefined);
  }
}

export function readSessionList<T>(key: string, sessionId: string): T[] {
  const list = readJson<T[]>(`${key}.${sessionId}`, []);
  return Array.isArray(list) ? list : [];
}

export function writeSessionList(key: string, sessionId: string, list: unknown[]): void {
  writeJson(`${key}.${sessionId}`, list);
}

export function readBrief(sessionId: string): StoredBrief | null {
  return readJson<StoredBrief | null>(`${BRIEF_KEY}.${sessionId}`, null);
}

export function writeBrief(sessionId: string, brief: StoredBrief): void {
  writeJson(`${BRIEF_KEY}.${sessionId}`, brief);
}

// Every conversation this browser has a brief of, its own chat first.
export function sessionsHere(): string[] {
  const briefs = tryStorage(
    () => Object.keys(localStorage).filter((key) => key.startsWith(`${BRIEF_KEY}.`)),
    [],
  ).map((key) => key.slice(BRIEF_KEY.length + 1));
  const ids = [ownSessionId(), begunSessionId(), ...briefs];
  return [...new Set(ids.filter((id) => id !== null))];
}

export function forgetBrief(sessionId: string): void {
  tryStorage(() => localStorage.removeItem(`${BRIEF_KEY}.${sessionId}`), undefined);
}

export function forgetSession(sessionId: string): void {
  tryStorage(() => {
    for (const key of [BRIEF_KEY, HIDDEN_KEY, PINNED_KEY])
      localStorage.removeItem(`${key}.${sessionId}`);
    for (const key of [SESSION_KEY, BEGUN_KEY])
      if (localStorage.getItem(key) === sessionId) localStorage.removeItem(key);
  }, undefined);
}

function removeWhere(storage: Storage, isGone: (key: string) => boolean): void {
  for (const key of Object.keys(storage)) if (isGone(key)) storage.removeItem(key);
}

// They hold the person's own words, so a forgotten one must not come back from here.
export function forgetBriefs(): void {
  tryStorage(() => removeWhere(localStorage, (key) => key.startsWith(BRIEF_KEY)), undefined);
}

export function forgetEverything(): void {
  const isOurs = (key: string): boolean => key.startsWith("matchi");
  tryStorage(() => removeWhere(localStorage, isOurs), undefined);
  tryStorage(() => removeWhere(sessionStorage, isOurs), undefined);
}

export function readFlag(key: string): boolean {
  return tryStorage(() => localStorage.getItem(key) === "true", false);
}

export function writeFlag(key: string, value: boolean): void {
  tryStorage(() => localStorage.setItem(key, String(value)), undefined);
}
