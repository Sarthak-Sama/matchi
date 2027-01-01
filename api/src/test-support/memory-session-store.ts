import { randomUUID } from "node:crypto";

import type { CreateEngine } from "@tokyo/shared";

import { mayUse } from "../agent/session-guard.js";
import { newSession, randomSeed } from "../agent/session.js";
import type {
  AgentSession,
  Lease,
  SessionStore,
  SessionStoreOptions,
  StoreFeatures,
} from "../agent/session.js";

// `get` returns the object `create` made, so mutations show up without `save`.
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, AgentSession>();
  private readonly leases = new Map<string, number>();
  private readonly makeSeed: () => number;
  private readonly makeId: () => string;
  saves = 0;

  constructor(
    private readonly createEngine: CreateEngine,
    private readonly features: StoreFeatures,
    options: SessionStoreOptions = {},
  ) {
    this.makeSeed = options.makeSeed ?? randomSeed;
    this.makeId = options.makeId ?? randomUUID;
  }

  create(accountId: string | null = null): Promise<AgentSession> {
    const seed = this.makeSeed();
    const session = {
      ...newSession(this.createEngine, this.features, seed, this.makeId()),
      accountId,
    };
    this.sessions.set(session.id, session);
    return Promise.resolve(session);
  }

  get(id: string): Promise<AgentSession | undefined> {
    return Promise.resolve(this.sessions.get(id));
  }

  acquire(id: string, ttlMs: number, viewer?: string | null): Promise<Lease | null> {
    const session = this.sessions.get(id);
    const isForeign = viewer !== undefined && !mayUse(session?.accountId, viewer);
    if (session === undefined || isForeign || (this.leases.get(id) ?? 0) > Date.now())
      return Promise.resolve(null);
    const expiry = Math.max(Date.now() + ttlMs, (this.leases.get(id) ?? 0) + 1);
    this.leases.set(id, expiry);
    return Promise.resolve({ version: session.version, token: String(expiry) });
  }

  release(id: string, lease: Lease): Promise<void> {
    if (String(this.leases.get(id)) === lease.token) this.leases.delete(id);
    return Promise.resolve();
  }

  save(session: AgentSession): Promise<void> {
    this.saves++;
    session.version += 1;
    this.sessions.set(session.id, session);
    return Promise.resolve();
  }
}
