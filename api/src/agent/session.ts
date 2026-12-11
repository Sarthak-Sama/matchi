import type { AnchorTimes, CreateEngine, Engine } from "@tokyo/shared";

import type { FeatureStore } from "./feature-store.js";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  /** On a user turn the client tagged, so a repeat of it can replay the reply. */
  turnId?: string;
}

export interface AgentSession {
  id: string;
  seed: number;
  engine: Engine;
  anchorTimes: AnchorTimes;
  turns: ChatTurn[];
  /** Prompt and completion tokens all its turns have used; the loop ends a session that reaches its cap. */
  tokensUsed: number;
  /** The stored version this session was read at; `save` only succeeds if it is still current. */
  version: number;
}

/** Another writer saved the session since it was read. */
export class SessionConflictError extends Error {
  constructor(id: string) {
    super(`Session "${id}" changed since it was read`);
    this.name = "SessionConflictError";
  }
}

/** The stored session was written in a shape this API does not read; the client starts over from its brief (HTTP 410). */
export class SessionOutdatedError extends Error {
  readonly reset = "schema";
  constructor(id: string) {
    super(`Session "${id}" was saved by an older version and can no longer be opened`);
    this.name = "SessionOutdatedError";
  }
}

/**
 * Shape of the stored session (agent_sessions.schema_version). Raise it only
 * when a stored row could no longer be read or would mean something else;
 * additive changes do not count.
 */
export const SESSION_SCHEMA_VERSION = 1;

/**
 * Stored turns are capped at 40 exchanges (user + assistant), which is
 * MAX_TURNS_PER_SESSION in loop.ts. Capping lower would hide old user turns
 * from the loop's per-session turn limit and so disable it.
 */
export const MAX_STORED_TURNS = 80;

/** A held lease. `token` identifies the holder; it is the lease's expiry, which each acquire sets anew. */
export interface Lease {
  version: number;
  token: string;
}

/**
 * Where agent sessions live between requests. Callers must `save` after any
 * change to the engine, anchorTimes or turns: with the database store, `get`
 * returns a fresh object rebuilt from the row, so unsaved changes are lost
 * when the request ends.
 *
 * A request that changes a session holds its lease: `acquire` before `get`,
 * `release` when done. `save` throws SessionConflictError if the version moved.
 */
export interface SessionStore {
  create(): Promise<AgentSession>;
  get(id: string): Promise<AgentSession | undefined>;
  /** The lease, or null when the session is leased by someone else or does not exist. */
  acquire(id: string, ttlMs: number): Promise<Lease | null>;
  /** Frees the lease only if it is still this holder's: an expired holder must not free its successor's. */
  release(id: string, lease: Lease): Promise<void>;
  save(session: AgentSession): Promise<void>;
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

export function copySession(session: AgentSession): AgentSession {
  return {
    ...session,
    anchorTimes: Object.fromEntries(
      Object.entries(session.anchorTimes).map(([id, v]) => [id, Float64Array.from(v)]),
    ),
    turns: session.turns.map((t) => ({ ...t })),
  };
}
