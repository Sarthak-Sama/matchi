import type { AnchorTimes, CreateEngine, Engine } from "@tokyo/shared";

import type { FeatureStore } from "./feature-store.js";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  turnId?: string;
}

export interface AgentSession {
  id: string;
  seed: number;
  engine: Engine;
  anchorTimes: AnchorTimes;
  turns: ChatTurn[];
  tokensUsed: number;
  version: number;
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
  create(): Promise<AgentSession>;
  get(id: string): Promise<AgentSession | undefined>;
  acquire(id: string, ttlMs: number): Promise<Lease | null>;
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
