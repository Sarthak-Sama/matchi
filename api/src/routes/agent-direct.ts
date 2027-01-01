import { ClientEvidenceSchema, ProfileSchema, StrengthSchema } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { searchAreas } from "../agent/area-name-match.js";
import { applyProfile } from "../agent/profile.js";
import { viewerOf } from "../agent/session-guard.js";
import { enforceDailyLimit } from "../agent/usage.js";
import type { AgentLimits } from "../config.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { runtimeFor } from "../homes/entitlements.js";
import type { DirectSessions } from "./lib/direct-session.js";
import {
  IdParamsSchema,
  createDirectSessions,
  findEvidence,
  forkSession,
  startSession,
  viewOf,
} from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentDirectDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  limits: AgentLimits;
}

const DEFAULT_EVIDENCE_SOURCE = "tap";

const CreateSessionBodySchema = z.object({ fromId: z.string().min(1).max(100).optional() });
const EvidenceBodySchema = z.object({ items: z.array(ClientEvidenceSchema).min(1).max(50) });
const EvidenceQuerySchema = z.object({ sessionId: z.string().min(1) });
const EditEvidenceParamsSchema = z.object({ id: z.string().min(1), evidenceId: z.string().min(1) });
const EditEvidenceBodySchema = z.object({ strength: StrengthSchema });
const ResolveConflictBodySchema = z
  .object({ keepId: z.string().min(1), dropId: z.string().min(1) })
  .refine((b) => b.keepId !== b.dropId, { message: "keepId and dropId must differ" });
const RecommendBodySchema = z.object({ k: z.number().int().min(1).max(20).optional() });
const WhyNotBodySchema = z.object({ localityId: z.string().min(1) });
const CompareBodySchema = z.object({ a: z.string().min(1), b: z.string().min(1) });

function registerSessionRoutes(
  app: FastifyInstance,
  deps: AgentDirectDeps,
  sessions: DirectSessions,
): void {
  app.post("/v1/agent/session", async (request) => {
    const { fromId } = parseOrThrow(CreateSessionBodySchema, request.body ?? {});
    await enforceDailyLimit(deps.pool, deps.limits, request.ip, "session");
    const [runtime, viewer] = await Promise.all([
      runtimeFor(deps.getRuntime, request),
      viewerOf(request),
    ]);
    const session =
      fromId === undefined
        ? await startSession(runtime, viewer, request.log)
        : await forkSession(deps.pool, runtime.sessions, fromId, viewer);
    return { sessionId: session.id, view: await viewOf(session, runtime, request.log) };
  });

  app.get("/v1/agent/session/:id", async (request) => {
    const { session, runtime } = await sessions.sessionFor(request);
    return { view: await viewOf(session, runtime, request.log), turns: session.turns };
  });

  app.put("/v1/agent/session/:id/profile", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    return sessions.mutate(request, id, async (session, runtime) => {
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
}

function registerEvidenceRoutes(app: FastifyInstance, sessions: DirectSessions): void {
  app.post("/v1/agent/session/:id/evidence", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    return sessions.mutate(request, id, async (session) => {
      const { items } = parseOrThrow(EvidenceBodySchema, request.body);
      const results = items.map((item) =>
        session.engine.observe({ ...item, source: item.source ?? DEFAULT_EVIDENCE_SOURCE }),
      );
      return { results };
    });
  });

  app.delete("/v1/agent/evidence/:id", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const { sessionId } = parseOrThrow(EvidenceQuerySchema, request.query);
    return sessions.mutate(request, sessionId, async (session) => {
      findEvidence(session, id);
      session.engine.removeEvidence(id);
      return {};
    });
  });

  app.put("/v1/agent/session/:id/evidence/:evidenceId", async (request) => {
    const { id, evidenceId } = parseOrThrow(EditEvidenceParamsSchema, request.params);
    const { strength } = parseOrThrow(EditEvidenceBodySchema, request.body);
    return sessions.mutate(request, id, async (session) => {
      const item = findEvidence(session, evidenceId);
      return { result: session.engine.observe({ ...item, strength }) };
    });
  });

  app.post("/v1/agent/session/:id/resolve-conflict", async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const { keepId, dropId } = parseOrThrow(ResolveConflictBodySchema, request.body);
    return sessions.mutate(request, id, async (session) => {
      findEvidence(session, keepId);
      findEvidence(session, dropId);
      session.engine.removeEvidence(dropId);
      return {};
    });
  });
}

function registerQueryRoutes(app: FastifyInstance, sessions: DirectSessions): void {
  app.post("/v1/agent/session/:id/recommend", async (request) => {
    const { session, runtime } = await sessions.sessionFor(request);
    const { k } = parseOrThrow(RecommendBodySchema, request.body ?? {});
    return { view: await viewOf(session, runtime, request.log, k) };
  });

  app.post("/v1/agent/session/:id/why-not", async (request) => {
    const { session, runtime } = await sessions.sessionFor(request);
    const { localityId } = parseOrThrow(WhyNotBodySchema, request.body);
    const result = session.engine.whyNot(localityId);
    if (result.kind !== "unknown_area") return { result };
    // People type a name.
    const [area] = searchAreas(runtime.features.areas, localityId.trim(), 1);
    if (!area) return { result };
    return {
      result: session.engine.whyNot(area.locality_id),
      name: area.name_en ?? area.name_ja,
    };
  });

  app.post("/v1/agent/session/:id/compare", async (request) => {
    const { session, runtime } = await sessions.sessionFor(request);
    const { a, b } = parseOrThrow(CompareBodySchema, request.body);
    for (const id of [a, b]) {
      if (!runtime.features.areaIndex.has(id)) {
        throw new ApiError(404, "AREA_NOT_FOUND", `Unknown area "${id}"`);
      }
    }
    return { result: session.engine.compare(a, b) };
  });

  app.post("/v1/agent/session/:id/relax", async (request) => {
    const { session } = await sessions.sessionFor(request);
    return { result: session.engine.relax() };
  });
}

export function registerAgentDirectRoute(app: FastifyInstance, deps: AgentDirectDeps): void {
  const sessions = createDirectSessions(deps.getRuntime);
  registerSessionRoutes(app, deps, sessions);
  registerEvidenceRoutes(app, sessions);
  registerQueryRoutes(app, sessions);
}
