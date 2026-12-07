import { EvidenceSchema, ProfileSchema, StrengthSchema } from "@tokyo/shared";
import type {
  AgentStateView,
  Engine,
  Evidence,
  LoggedEvidence,
  ObserveResult,
  Recommendation,
} from "@tokyo/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { ApiError } from "../application.js";
import { applyProfile } from "../agent/profile.js";
import type { AgentRuntime } from "../agent/runtime.js";
import type { AgentSession, Lease, SessionStore } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import { checkAndCount } from "../agent/usage.js";
import type { UsageKind } from "../agent/usage.js";
import type { DbPool } from "../db.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentDirectDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

const DIRECT_LEASE_TTL_MS = 5_000;

const EvidenceBodySchema = z.object({ items: z.array(EvidenceSchema).min(1).max(50) });
const RecommendBodySchema = z.object({ k: z.number().int().min(1).max(20).optional() });
const WhyNotBodySchema = z.object({ localityId: z.string().min(1) });
const CompareBodySchema = z.object({ a: z.string().min(1), b: z.string().min(1) });
const CreateSessionBodySchema = z.object({ fromId: z.string().min(1).max(100).optional() });
const SessionParamsSchema = z.object({ id: z.string().min(1) });
const EvidenceParamsSchema = z.object({ id: z.string().min(1) });
const EditEvidenceParamsSchema = z.object({ id: z.string().min(1), evidenceId: z.string().min(1) });
const EditEvidenceBodySchema = z.object({ strength: StrengthSchema });
const ResolveConflictBodySchema = z
  .object({ keepId: z.string().min(1), dropId: z.string().min(1) })
  .refine((b) => b.keepId !== b.dropId, { message: "keepId and dropId must differ" });
const EvidenceQuerySchema = z.object({ sessionId: z.string().min(1) });

async function requireSession(sessions: SessionStore, id: string): Promise<AgentSession> {
  const session = await sessions.get(id);
  if (session === undefined) {
    throw new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${id}"`);
  }
  return session;
}

function findEvidence(session: AgentSession, evidenceId: string): Evidence {
  const item = session.engine.snapshot().evidence.find((e) => e.id === evidenceId);
  if (item === undefined)
    throw new ApiError(
      404,
      "EVIDENCE_NOT_FOUND",
      `Unknown evidence "${evidenceId}" in this session`,
    );
  return item;
}

const BUSY_MESSAGE = "Another request is using this session; try again in a moment.";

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

export async function enforceDailyLimit(pool: DbPool, ip: string, kind: UsageKind): Promise<void> {
  const decision = await checkAndCount(pool, { ip, kind });
  if (decision.ok) return;
  const message =
    decision.code === "DAILY_LIMIT"
      ? "Daily limit reached; try again tomorrow."
      : "The agent has used its budget for today; try again tomorrow.";
  throw new ApiError(decision.status, decision.code, message);
}

async function forkSession(sessions: SessionStore, fromId: string): Promise<AgentSession> {
  const source = await requireSession(sessions, fromId);
  const fork = await sessions.create();
  fork.engine.restore(source.engine.snapshot(), source.anchorTimes);
  fork.seed = source.seed;
  fork.anchorTimes = { ...source.anchorTimes };
  await sessions.save(fork);
  return fork;
}

export function buildView(engine: Engine, k?: number): AgentStateView {
  const snapshot = engine.snapshot();
  let recommendation: Recommendation | null;
  try {
    recommendation = engine.recommend(k);
  } catch {
    recommendation = null;
  }
  return {
    profile: snapshot.profile,
    evidence: snapshot.evidence as LoggedEvidence[],
    belief: engine.beliefSummary(),
    recommendation,
    riskYen: recommendation?.riskYen ?? null,
    excluded: recommendation?.excluded ?? null,
  };
}

export function registerAgentDirectRoute(app: FastifyInstance, deps: AgentDirectDeps): void {
  const sessionFor = async (
    request: FastifyRequest,
  ): Promise<{ session: AgentSession; runtime: AgentRuntime }> => {
    const { id } = parseOrThrow(SessionParamsSchema, request.params);
    const runtime = await deps.getRuntime();
    return { session: await requireSession(runtime.sessions, id), runtime };
  };

  const withLease = async <T>(
    sessionId: string,
    run: (runtime: AgentRuntime) => Promise<T>,
    log: FastifyBaseLogger,
  ): Promise<T> => {
    const runtime = await deps.getRuntime();
    const lease = await acquireLease(runtime.sessions, sessionId, DIRECT_LEASE_TTL_MS);
    try {
      return await run(runtime);
    } catch (err) {
      if (err instanceof SessionConflictError)
        throw new ApiError(409, "SESSION_BUSY", BUSY_MESSAGE);
      throw err;
    } finally {
      await releaseLease(runtime.sessions, sessionId, lease, log);
    }
  };

  app.post("/v1/agent/session", async (request, reply) => {
    const { fromId } = parseOrThrow(CreateSessionBodySchema, request.body ?? {});
    await enforceDailyLimit(deps.pool, request.ip, "session");
    const { sessions } = await deps.getRuntime();
    const session =
      fromId === undefined ? await sessions.create() : await forkSession(sessions, fromId);
    reply.status(200).send({ sessionId: session.id, view: buildView(session.engine) });
  });

  app.get("/v1/agent/session/:id", async (request, reply) => {
    const { session } = await sessionFor(request);
    reply.status(200).send({ view: buildView(session.engine), turns: session.turns });
  });

  app.put("/v1/agent/session/:id/profile", async (request, reply) => {
    const { id } = parseOrThrow(SessionParamsSchema, request.params);
    const payload = await withLease(
      id,
      async (runtime) => {
        const session = await requireSession(runtime.sessions, id);
        const profile = parseOrThrow(ProfileSchema, request.body);

        const result = await applyProfile(
          session,
          profile,
          runtime.computeAnchorTimes,
          runtime.features.areas,
        );
        await runtime.sessions.save(session);
        return { result, view: buildView(session.engine) };
      },
      request.log,
    );
    reply.status(200).send(payload);
  });

  app.post("/v1/agent/session/:id/evidence", async (request, reply) => {
    const { id } = parseOrThrow(SessionParamsSchema, request.params);
    const payload = await withLease(
      id,
      async (runtime) => {
        const session = await requireSession(runtime.sessions, id);
        const { items } = parseOrThrow(EvidenceBodySchema, request.body);
        const results: ObserveResult[] = items.map((item) =>
          session.engine.observe({ ...item, source: item.source ?? "tap" }),
        );
        await runtime.sessions.save(session);
        return { results, view: buildView(session.engine) };
      },
      request.log,
    );
    reply.status(200).send(payload);
  });

  app.delete("/v1/agent/evidence/:id", async (request, reply) => {
    const { id } = parseOrThrow(EvidenceParamsSchema, request.params);
    const { sessionId } = parseOrThrow(EvidenceQuerySchema, request.query);
    const payload = await withLease(
      sessionId,
      async ({ sessions }) => {
        const session = await requireSession(sessions, sessionId);
        if (!session.engine.snapshot().evidence.some((e) => e.id === id)) {
          throw new ApiError(404, "EVIDENCE_NOT_FOUND", `Unknown evidence "${id}" in this session`);
        }
        session.engine.removeEvidence(id);
        await sessions.save(session);
        return { view: buildView(session.engine) };
      },
      request.log,
    );
    reply.status(200).send(payload);
  });

  app.put("/v1/agent/session/:id/evidence/:evidenceId", async (request, reply) => {
    const { id, evidenceId } = parseOrThrow(EditEvidenceParamsSchema, request.params);
    const { strength } = parseOrThrow(EditEvidenceBodySchema, request.body);
    const payload = await withLease(
      id,
      async ({ sessions }) => {
        const session = await requireSession(sessions, id);
        const item = findEvidence(session, evidenceId);
        const result = session.engine.observe({ ...item, strength });
        await sessions.save(session);
        return { result, view: buildView(session.engine) };
      },
      request.log,
    );
    reply.status(200).send(payload);
  });

  app.post("/v1/agent/session/:id/resolve-conflict", async (request, reply) => {
    const { id } = parseOrThrow(SessionParamsSchema, request.params);
    const { keepId, dropId } = parseOrThrow(ResolveConflictBodySchema, request.body);
    const payload = await withLease(
      id,
      async ({ sessions }) => {
        const session = await requireSession(sessions, id);
        findEvidence(session, keepId);
        findEvidence(session, dropId);
        session.engine.removeEvidence(dropId);
        await sessions.save(session);
        return { view: buildView(session.engine) };
      },
      request.log,
    );
    reply.status(200).send(payload);
  });

  app.post("/v1/agent/session/:id/recommend", async (request, reply) => {
    const { session } = await sessionFor(request);
    const { k } = parseOrThrow(RecommendBodySchema, request.body ?? {});
    reply.status(200).send({ view: buildView(session.engine, k) });
  });

  app.post("/v1/agent/session/:id/why-not", async (request, reply) => {
    const { session } = await sessionFor(request);
    const { localityId } = parseOrThrow(WhyNotBodySchema, request.body);
    reply.status(200).send({ result: session.engine.whyNot(localityId) });
  });

  app.post("/v1/agent/session/:id/compare", async (request, reply) => {
    const { session, runtime } = await sessionFor(request);
    const { a, b } = parseOrThrow(CompareBodySchema, request.body);
    for (const id of [a, b]) {
      if (!runtime.features.areaIndex.has(id)) {
        throw new ApiError(404, "AREA_NOT_FOUND", `Unknown area "${id}"`);
      }
    }
    reply.status(200).send({ result: session.engine.compare(a, b) });
  });

  app.post("/v1/agent/session/:id/relax", async (request, reply) => {
    const { session } = await sessionFor(request);
    reply.status(200).send({ result: session.engine.relax() });
  });
}
