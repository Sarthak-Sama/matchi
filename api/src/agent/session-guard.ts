import type { FastifyBaseLogger } from "fastify";

import { ApiError } from "../errors.js";
import type { AgentSession, Lease, SessionStore } from "./session.js";

export const BUSY_MESSAGE = "Another request is using this session; try again in a moment.";

export async function requireSession(sessions: SessionStore, id: string): Promise<AgentSession> {
  const session = await sessions.get(id);
  if (session === undefined) {
    throw new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${id}"`);
  }
  return session;
}

/** Takes the session's lease, or throws 404 for an unknown session and 409 SESSION_BUSY for a busy one. */
export async function acquireLease(
  sessions: SessionStore,
  id: string,
  ttlMs: number,
): Promise<Lease> {
  const lease = await sessions.acquire(id, ttlMs);
  if (lease !== null) return lease;
  // acquire answers null for both cases; only a missing session is a 404.
  await requireSession(sessions, id);
  throw new ApiError(409, "SESSION_BUSY", BUSY_MESSAGE);
}

/** A failure is not worth failing the request: the lease expires on its own. */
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
