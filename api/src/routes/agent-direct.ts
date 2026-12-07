import { EvidenceSchema, ProfileSchema, StrengthSchema } from "@tokyo/shared";
import type { LoggedEvidence } from "@tokyo/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { applyProfile } from "../agent/profile.js";
import type { AgentSession, SessionStore } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import {
  BUSY_MESSAGE,
  acquireLease,
  releaseLease,
  requireSession,
} from "../agent/session-guard.js";
import { buildView } from "../agent/state-view.js";
import { enforceDailyLimit } from "../agent/usage.js";
import type { AgentLimits } from "../config.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentDirectDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  limits: AgentLimits;
}

/** A direct mutation is one quick read-modify-write; the lease only has to outlast that. */
const DIRECT_LEASE_TTL_MS = 5_000;

const EvidenceBodySchema = z.object({ items: z.array(EvidenceSchema).min(1).max(50) });
const RecommendBodySchema = z.object({ k: z.number().int().min(1).max(20).optional() });
const WhyNotBodySchema = z.object({ localityId: z.string().min(1) });
const CompareBodySchema = z.object({ a: z.string().min(1), b: z.string().min(1) });
const CreateSessionBodySchema = z.object({ fromId: z.string().min(1).max(100).optional() });
const IdParamsSchema = z.object({ id: z.string().min(1) });
const EditEvidenceParamsSchema = z.object({ id: z.string().min(1), evidenceId: z.string().min(1) });
const EditEvidenceBodySchema = z.object({ strength: StrengthSchema });
const ResolveConflictBodySchema = z
  .object({ keepId: z.string().min(1), dropId: z.string().min(1) })
  .refine((b) => b.keepId !== b.dropId, { message: "keepId and dropId must differ" });
const EvidenceQuerySchema = z.object({ sessionId: z.string().min(1) });

function findEvidence(session: AgentSession, evidenceId: string): LoggedEvidence {
  const item = session.engine.snapshot().evidence.find((e) => e.id === evidenceId);
  if (item === undefined)
    throw new ApiError(
      404,
      "EVIDENCE_NOT_FOUND",
      `Unknown evidence "${evidenceId}" in this session`,
    );
  return item as LoggedEvidence;
}

/** A new session with the source's profile and evidence and no turns, for share links and "continue in a new chat". */
async function forkSession(sessions: SessionStore, fromId: string): Promise<AgentSession> {
  const source = await requireSession(sessions, fromId);
  const fork = await sessions.create();
  fork.engine.restore(source.engine.snapshot(), source.anchorTimes);
  fork.seed = source.seed;
  fork.anchorTimes = { ...source.anchorTimes };
  await sessions.save(fork);
  return fork;
}

/**
 * Sessions persist between requests (see SessionStore): the routes that change
 * engine state (profile, evidence add, edit and remove) save before replying.
 * The others only read.
 */
export function registerAgentDirectRoute(app: FastifyInstance, deps: AgentDirectDeps): void {
  const sessionFor = async (
    request: FastifyRequest,
  ): Promise<{ session: AgentSession; runtime: AgentRuntime }> => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const runtime = await deps.getRuntime();
    return { session: await requireSession(runtime.sessions, id), runtime };
  };

  // Reads the session under its lease, lets `change` edit it, saves, and answers with the changed parts and the new view.
  const mutateSession = async (
    sessionId: string,
    log: FastifyBaseLogger,
    change: (session: AgentSession, runtime: AgentRuntime) => Promise<object>,
  ): Promise<object> => {
    const runtime = await deps.getRuntime();
    const lease = await acquireLease(runtime.sessions, sessionId, DIRECT_LEASE_TTL_MS);
    try {
      const session = await requireSession(runtime.sessions, sessionId);
      const changed = await change(session, runtime);
      await runtime.sessions.save(session);
      return { ...changed, view: buildView(session.engine) };
    } catch (err) {
      if (err instanceof SessionConflictError)
        throw new ApiError(409, "SESSION_BUSY", BUSY_MESSAGE);
      throw err;
    } finally {
      await releaseLease(runtime.sessions, sessionId, lease, log);
    }
  };

  app.post("/v1/agent/session", async (request) => {
    const { fromId } = parseOrThrow(CreateSessionBodySchema, request.body ?? {});
    await enforceDailyLimit(deps.pool, deps.limits, request.ip, "session");
    const { sessions } = await deps.getRuntime();
    const session =
      fromId === undefined ? await sessions.create() : await forkSession(sessions, fromId);
    return { sessionId: session.id, view: buildView(session.engine) };
  });

  app.get("/v1/agent/session/:id", async (request) => {
    const { session } = await sessionFor(request);
    return { view: buildView(session.engine), turns: session.turns };
  });

  app.put("/v1/agent/session/:id/profile", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    return mutateSession(id, request.log, async (session, runtime) => {
      const profile = parseOrThrow(ProfileSchema, request.body);
      const result = await applyProfile(
        session,
        profile,
        runtime.computeAnchorTimes,
        runtime.features.areas,
      );
      return { result };
    });
  });

  app.post("/v1/agent/session/:id/evidence", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    return mutateSession(id, request.log, async (session) => {
      const { items } = parseOrThrow(EvidenceBodySchema, request.body);
      // Direct routes carry the person's taps by default; the page may also send its own implicit
      // tracking (viewed_area) or replay text-sourced items. The engine's validateEvidence is the guard.
      const results = items.map((item) =>
        session.engine.observe({ ...item, source: item.source ?? "tap" }),
      );
      return { results };
    });
  });

  app.delete("/v1/agent/evidence/:id", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const { sessionId } = parseOrThrow(EvidenceQuerySchema, request.query);
    return mutateSession(sessionId, request.log, async (session) => {
      findEvidence(session, id);
      session.engine.removeEvidence(id);
      return {};
    });
  });

  // The same id is an edit, so the item keeps its place in the log and its source.
  app.put("/v1/agent/session/:id/evidence/:evidenceId", async (request) => {
    const { id, evidenceId } = parseOrThrow(EditEvidenceParamsSchema, request.params);
    const { strength } = parseOrThrow(EditEvidenceBodySchema, request.body);
    return mutateSession(id, request.log, async (session) => {
      const item = findEvidence(session, evidenceId);
      return { result: session.engine.observe({ ...item, strength }) };
    });
  });

  // The person says which of two conflicting statements holds; the other is removed.
  app.post("/v1/agent/session/:id/resolve-conflict", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const { keepId, dropId } = parseOrThrow(ResolveConflictBodySchema, request.body);
    return mutateSession(id, request.log, async (session) => {
      findEvidence(session, keepId);
      findEvidence(session, dropId);
      session.engine.removeEvidence(dropId);
      return {};
    });
  });

  app.post("/v1/agent/session/:id/recommend", async (request) => {
    const { session } = await sessionFor(request);
    const { k } = parseOrThrow(RecommendBodySchema, request.body ?? {});
    return { view: buildView(session.engine, k) };
  });

  app.post("/v1/agent/session/:id/why-not", async (request) => {
    const { session } = await sessionFor(request);
    const { localityId } = parseOrThrow(WhyNotBodySchema, request.body);
    return { result: session.engine.whyNot(localityId) };
  });

  app.post("/v1/agent/session/:id/compare", async (request) => {
    const { session, runtime } = await sessionFor(request);
    const { a, b } = parseOrThrow(CompareBodySchema, request.body);
    for (const id of [a, b]) {
      if (!runtime.features.areaIndex.has(id)) {
        throw new ApiError(404, "AREA_NOT_FOUND", `Unknown area "${id}"`);
      }
    }
    return { result: session.engine.compare(a, b) };
  });

  app.post("/v1/agent/session/:id/relax", async (request) => {
    const { session } = await sessionFor(request);
    return { result: session.engine.relax() };
  });
}
