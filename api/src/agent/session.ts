import type { AnchorTimes, CreateEngine, Engine } from "@tokyo/shared";

import type { LastShown } from "../homes/service.js";
import type { FeatureStore } from "./feature-store.js";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  turnId?: string;
}

export interface AgentSession {
  id: string;
  // The account it belongs to. Without one, whoever holds the id may use it.
  accountId?: string | null;
  seed: number;
  engine: Engine;
  anchorTimes: AnchorTimes;
  turns: ChatTurn[];
  tokensUsed: number;
  version: number;
  shown?: LastShown;
  // The picks the last message was about, best first.
  told?: string[];
}

export class SessionConflictError extends Error {
  constructor(id: string) {
    super(`Session "${id}" changed since it was read`);
    this.name = "SessionConflictError";
  }
}

export class SessionOutdatedError extends Error {
  readonly reset = "schema";
  constructor(id: string) {
    super(`Session "${id}" was saved by an older version and can no longer be opened`);
    this.name = "SessionOutdatedError";
  }
}

export const SESSION_SCHEMA_VERSION = 1;

// Must hold every user turn the loop's MAX_TURNS_PER_SESSION counts, or that limit stops working.
export const MAX_STORED_TURNS = 80;

export interface Lease {
  version: number;
  token: string;
}

export interface SessionStore {
  create(accountId?: string | null): Promise<AgentSession>;
  // Does not ask who is calling, because the worker reads conversations too. Routes use
  // requireSession in session-guard.ts.
  get(id: string): Promise<AgentSession | undefined>;
  // With a viewer, also null when the conversation belongs to someone else.
  acquire(id: string, ttlMs: number, viewer?: string | null): Promise<Lease | null>;
  release(id: string, lease: Lease): Promise<void>;
  save(session: AgentSession): Promise<void>;
  // Saves only `shown`, and only if nothing else was saved since the conversation was read.
  keepShown?(session: AgentSession): Promise<void>;
}

export interface SessionStoreOptions {
  makeSeed?: () => number;
  makeId?: () => string;
}

export type StoreFeatures = Pick<FeatureStore, "areas" | "params"> &
  Partial<Pick<FeatureStore, "release">>;

export const randomSeed = (): number => Math.floor(Math.random() * 2 ** 31);

export function newSession(
  createEngine: CreateEngine,
  features: StoreFeatures,
  seed: number,
  id: string,
): AgentSession {
  return {
    id,
    seed,
    engine: createEngine(features.areas, features.params, seed),
    anchorTimes: {},
    turns: [],
    tokensUsed: 0,
    version: 0,
  };
}

const TITLE_LENGTH = 60;

export function shortTitle(text: string): string | null {
  const letters = [...text.replace(/\s+/g, " ").trim()];
  if (letters.length <= TITLE_LENGTH) return letters.join("") || null;
  return `${letters
    .slice(0, TITLE_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
}

// The first thing the person said, or null before they say anything.
export function titleOf(session: Pick<AgentSession, "turns">): string | null {
  return shortTitle(session.turns.find((turn) => turn.role === "user")?.content ?? "");
}

export function copySession(session: AgentSession): AgentSession {
  return {
    ...session,
    anchorTimes: Object.fromEntries(
      Object.entries(session.anchorTimes).map(([id, v]) => [id, Float64Array.from(v)]),
    ),
    turns: session.turns.map((t) => ({ ...t })),
  };
}
