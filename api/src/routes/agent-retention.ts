import { timingSafeEqual } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { sessionNotFound, viewerOf } from "../agent/session-guard.js";
import { deleteExpiredSessions, deleteSessionData } from "../agent/session-store-pg.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRetentionDeps {
  pool: DbPool;
  cronSecret: string | undefined;
}

const ParamsSchema = z.object({ id: z.uuid() });

function bearerMatches(header: string | undefined, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function registerAgentRetentionRoute(app: FastifyInstance, deps: AgentRetentionDeps): void {
  app.delete("/v1/agent/sessions/:id", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const answer = await deleteSessionData(deps.pool, id, await viewerOf(request));
    if (answer === "not_yours") throw sessionNotFound(id);
    if (answer === "busy") {
      throw new ApiError(
        409,
        "SESSION_BUSY",
        "A reply is still being written; try again in a moment",
      );
    }
    return reply.status(204).send();
  });

  app.get("/v1/agent/cleanup", async (request) => {
    if (deps.cronSecret === undefined) {
      throw new ApiError(503, "CLEANUP_NOT_CONFIGURED", "CRON_SECRET is not set");
    }
    if (!bearerMatches(request.headers.authorization, deps.cronSecret)) {
      throw new ApiError(401, "UNAUTHORIZED", "Missing or wrong cron secret");
    }
    return { deleted: await deleteExpiredSessions(deps.pool) };
  });
}
