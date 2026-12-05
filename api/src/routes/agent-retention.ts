// Retention and deletion of agent sessions.
//   DELETE /v1/agent/sessions/:id  removes everything stored for one session.
//   GET /v1/agent/cleanup          the daily Vercel Cron: deletes sessions past
//                                  their TTL (otherwise this only ran when a
//                                  new session was created).
import { timingSafeEqual } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { ApiError } from "../application.js";
import { SESSION_TTL_DAYS } from "../agent/session.js";
import type { DbPool } from "../db.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRetentionDeps {
  pool: DbPool;
  /** Vercel Cron sends it as a bearer token; unset means the cleanup route is off. */
  cronSecret: string | undefined;
}

const ParamsSchema = z.object({ id: z.uuid() });

/**
 * Deletes the session, its consented outcome and its events in one statement,
 * so a failure cannot leave the outcome behind. Nothing is deleted while a turn
 * holds the session's lease: its final save and event would land after the delete.
 */
export async function deleteSessionData(pool: DbPool, id: string): Promise<"deleted" | "busy"> {
  const result = (await pool.query(
    `WITH busy AS (SELECT 1 FROM public.agent_sessions WHERE id = $1 AND lease_until >= now()),
          s AS (DELETE FROM public.agent_sessions WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          o AS (DELETE FROM public.session_outcomes WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy)),
          e AS (DELETE FROM public.agent_events WHERE session_id = $1 AND NOT EXISTS (SELECT 1 FROM busy))
     SELECT EXISTS (SELECT 1 FROM busy) AS busy`,
    [id],
  )) as { rows: { busy: boolean }[] };
  return result.rows[0]?.busy === true ? "busy" : "deleted";
}

/**
 * Sessions untouched for the TTL. Outcomes and events stay: a consented outcome
 * outlives its session by design, and events carry no chat text.
 */
export async function cleanupExpiredSessions(pool: DbPool, days: number = SESSION_TTL_DAYS): Promise<number> {
  const result = (await pool.query(
    `WITH d AS (DELETE FROM public.agent_sessions WHERE updated_at < now() - make_interval(days => $1::int) RETURNING 1)
     SELECT count(*)::int AS deleted FROM d`,
    [days],
  )) as { rows: { deleted: number }[] };
  return result.rows[0]?.deleted ?? 0;
}

function bearerMatches(header: string | undefined, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function registerAgentRetentionRoute(app: FastifyInstance, deps: AgentRetentionDeps): void {
  app.delete("/v1/agent/sessions/:id", async (request, reply) => {
    const { id } = parseOrThrow(ParamsSchema, request.params);
    if ((await deleteSessionData(deps.pool, id)) === "busy") {
      throw new ApiError(409, "SESSION_BUSY", "A reply is still being written; try again in a moment");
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
    return { deleted: await cleanupExpiredSessions(deps.pool) };
  });
}
