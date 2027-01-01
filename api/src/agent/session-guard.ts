import type { FastifyBaseLogger, FastifyRequest } from "fastify";

import { currentAccount } from "../auth/current-account.js";
import { ApiError } from "../errors.js";
import type { AgentSession, Lease, SessionStore } from "./session.js";

export const BUSY_MESSAGE = "Another request is using this session; try again in a moment.";

// The account of the person asking, or null for an anonymous visitor.
export type Viewer = string | null;

export const viewerOf = async (request: FastifyRequest): Promise<Viewer> =>
  (await currentAccount(request))?.id ?? null;

// The same answer for a conversation that belongs to someone else as for one that never was.
export const sessionNotFound = (id: string): ApiError =>
  new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${id}"`);

export const mayUse = (owner: string | null | undefined, viewer: Viewer): boolean =>
  owner === null || owner === undefined || owner === viewer;

// Every route opens a conversation through here.
export async function requireSession(
  sessions: SessionStore,
  id: string,
  viewer: Viewer,
): Promise<AgentSession> {
  const session = await sessions.get(id);
  if (session === undefined || !mayUse(session.accountId, viewer)) throw sessionNotFound(id);
  return session;
}

export async function acquireLease(
  sessions: SessionStore,
  id: string,
  ttlMs: number,
  viewer: Viewer,
): Promise<Lease> {
  const lease = await sessions.acquire(id, ttlMs, viewer);
  if (lease !== null) return lease;
  // acquire answers null for a busy session too; only one this viewer can't see is a 404.
  await requireSession(sessions, id, viewer);
  throw new ApiError(409, "SESSION_BUSY", BUSY_MESSAGE);
}

export async function releaseLease(
  sessions: SessionStore,
  id: string,
  lease: Lease,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    await sessions.release(id, lease);
  } catch (err) {
    log.warn({ err, sessionId: id }, "agent session lease release failed");
  }
}
