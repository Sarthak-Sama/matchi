import type { AgentStateView, LoggedEvidence } from "@tokyo/shared";
import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../../agent/agent-runtime.js";
import type { AgentSession, SessionStore } from "../../agent/session.js";
import { SessionConflictError } from "../../agent/session.js";
import {
  BUSY_MESSAGE,
  acquireLease,
  releaseLease,
  requireSession,
} from "../../agent/session-guard.js";
import { buildSessionView } from "../../agent/state-view.js";
import { ApiError } from "../../errors.js";
import { parseOrThrow } from "./validation.js";

const DIRECT_LEASE_TTL_MS = 5_000;

export const IdParamsSchema = z.object({ id: z.string().min(1) });

export type SessionChange = (session: AgentSession, runtime: AgentRuntime) => Promise<object>;

export const viewOf = (
  session: AgentSession,
  runtime: AgentRuntime,
  log: FastifyBaseLogger,
  k?: number,
): Promise<AgentStateView> => {
  const onError = (err: unknown): void => log.error({ err, sessionId: session.id }, "homes failed");
  return buildSessionView(session, runtime.homes, onError, k);
};

export interface DirectSessions {
  sessionFor(request: FastifyRequest): Promise<{ session: AgentSession; runtime: AgentRuntime }>;
  mutate(sessionId: string, log: FastifyBaseLogger, change: SessionChange): Promise<object>;
}

export function createDirectSessions(getRuntime: () => Promise<AgentRuntime>): DirectSessions {
  return {
    async sessionFor(request) {
      const { id } = parseOrThrow(IdParamsSchema, request.params);
      const runtime = await getRuntime();
      return { session: await requireSession(runtime.sessions, id), runtime };
    },

    async mutate(sessionId, log, change) {
      const runtime = await getRuntime();
      const lease = await acquireLease(runtime.sessions, sessionId, DIRECT_LEASE_TTL_MS);
      try {
        const session = await requireSession(runtime.sessions, sessionId);
        const changed = await change(session, runtime);
        await runtime.sessions.save(session);
        return { ...changed, view: await viewOf(session, runtime, log) };
      } catch (err) {
        if (err instanceof SessionConflictError) {
          throw new ApiError(409, "SESSION_BUSY", BUSY_MESSAGE);
        }
        throw err;
      } finally {
        await releaseLease(runtime.sessions, sessionId, lease, log);
      }
    },
  };
}

export function findEvidence(session: AgentSession, evidenceId: string): LoggedEvidence {
  const item = session.engine.snapshot().evidence.find((e) => e.id === evidenceId);
  if (item === undefined) {
    throw new ApiError(
      404,
      "EVIDENCE_NOT_FOUND",
      `Unknown evidence "${evidenceId}" in this session`,
    );
  }
  return item as LoggedEvidence;
}

export async function forkSession(sessions: SessionStore, fromId: string): Promise<AgentSession> {
  const source = await requireSession(sessions, fromId);
  const fork = await sessions.create();
  fork.engine.restore(source.engine.snapshot(), source.anchorTimes);
  fork.seed = source.seed;
  fork.anchorTimes = { ...source.anchorTimes };
  await sessions.save(fork);
  return fork;
}
