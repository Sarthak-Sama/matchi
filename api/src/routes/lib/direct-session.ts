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
  viewerOf,
  type Viewer,
} from "../../agent/session-guard.js";
import { buildSessionView } from "../../agent/state-view.js";
import { withoutRememberedWords } from "../../agent/memories.js";
import { rowsOf, type DbPool } from "../../db.js";
import { ApiError } from "../../errors.js";
import { runtimeFor } from "../../homes/entitlements.js";
import { parseOrThrow } from "./validation.js";

const DIRECT_LEASE_TTL_MS = 5_000;

export const IdParamsSchema = z.object({ id: z.string().min(1) });

export type SessionChange = (session: AgentSession, runtime: AgentRuntime) => Promise<object>;

export const viewOf = async (
  session: AgentSession,
  runtime: AgentRuntime,
  log: FastifyBaseLogger,
  k?: number,
): Promise<AgentStateView> => {
  const onError = (err: unknown): void => log.error({ err, sessionId: session.id }, "homes failed");
  const before = session.shown;
  const view = await buildSessionView(session, runtime.homes, onError, k);
  // The next message may reach an instance that never made this view.
  if (session.shown && session.shown !== before) {
    await runtime.sessions.keepShown?.(session).catch(onError);
  }
  return view;
};

export interface DirectSessions {
  sessionFor(request: FastifyRequest): Promise<{ session: AgentSession; runtime: AgentRuntime }>;
  mutate(request: FastifyRequest, sessionId: string, change: SessionChange): Promise<object>;
}

// For after a save. What was saved stays saved if this fails, and the next change keeps it too.
export async function keepMemories(
  { memories }: Pick<AgentRuntime, "memories">,
  session: AgentSession,
  log: FastifyBaseLogger,
): Promise<void> {
  if (!memories || !session.accountId) return;
  try {
    await memories.keep(session.accountId, session);
  } catch (err) {
    log.warn({ err, sessionId: session.id }, "keeping memories failed");
  }
}

export function createDirectSessions(getRuntime: () => Promise<AgentRuntime>): DirectSessions {
  return {
    async sessionFor(request) {
      const { id } = parseOrThrow(IdParamsSchema, request.params);
      const [runtime, viewer] = await Promise.all([
        runtimeFor(getRuntime, request),
        viewerOf(request),
      ]);
      return { session: await requireSession(runtime.sessions, id, viewer), runtime };
    },

    async mutate(request, sessionId, change) {
      const { log } = request;
      const [runtime, viewer] = await Promise.all([
        runtimeFor(getRuntime, request),
        viewerOf(request),
      ]);
      const lease = await acquireLease(runtime.sessions, sessionId, DIRECT_LEASE_TTL_MS, viewer);
      try {
        const session = await requireSession(runtime.sessions, sessionId, viewer);
        const changed = await change(session, runtime);
        await runtime.sessions.save(session);
        await keepMemories(runtime, session, log);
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

// A conversation begun while signed in belongs to that account, and starts with what it remembers.
export async function startSession(
  { sessions, memories }: AgentRuntime,
  viewer: Viewer,
  log: FastifyBaseLogger,
): Promise<AgentSession> {
  const session = await sessions.create(viewer);
  if (viewer === null || !memories) return session;
  try {
    await memories.recall(viewer, session);
    await sessions.save(session);
    return session;
  } catch (err) {
    log.warn({ err, sessionId: session.id }, "recalling memories failed");
    return requireSession(sessions, session.id, viewer);
  }
}

// The copy behind a share link. It belongs to nobody, so whoever gets the link can open it. What the
// owner said in other conversations still counts there, but not in their words.
export async function forkSession(
  pool: DbPool,
  sessions: SessionStore,
  fromId: string,
  viewer: Viewer,
): Promise<AgentSession> {
  const source = await requireSession(sessions, fromId, viewer);
  const fork = await sessions.create();
  const snapshot = source.engine.snapshot();
  const recalled = await rowsOf<{ text: string }>(
    pool,
    `SELECT substr(item_key, length('profile:openWish:') + 1) AS text
     FROM public.memory_recalls WHERE session_id = $1 AND starts_with(item_key, 'profile:openWish:')`,
    [fromId],
  );
  const { home } = snapshot.profile;
  const wordsHere = home?.openWishes?.filter((wish) => !recalled.some(({ text }) => text === wish));
  const profile = {
    ...snapshot.profile,
    ...(home && { home: { ...home, openWishes: wordsHere } }),
  };
  fork.engine.restore(
    {
      ...snapshot,
      profile,
      evidence: withoutRememberedWords(snapshot.evidence as LoggedEvidence[]),
    },
    source.anchorTimes,
  );
  fork.seed = source.seed;
  fork.anchorTimes = { ...source.anchorTimes };
  await sessions.save(fork);
  return fork;
}
