import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { sessionNotFound, viewerOf } from "../agent/session-guard.js";
import { rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentEventsDeps {
  pool: DbPool;
}

const EVENT_KINDS = [
  "impression",
  "open",
  "like",
  "dislike",
  "map_click",
  "listing_click",
  "share",
  "chosen",
] as const;
const MAX_BATCH = 50;
const MAX_PAYLOAD_CHARS = 1_000;

const EventSchema = z.object({
  sessionId: z.string().uuid(),
  kind: z.enum(EVENT_KINDS),
  areaId: z.string().min(1).max(100).optional(),
  payload: z
    .record(z.string(), z.unknown())
    .refine((p) => JSON.stringify(p).length <= MAX_PAYLOAD_CHARS, "payload is too large")
    .optional(),
});
const BodySchema = z.object({ items: z.array(EventSchema).min(1).max(MAX_BATCH) });

const EVENTS_RATE_LIMIT = { max: 60, timeWindow: "1 minute" };

function parseBeaconBody(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "Request body is not valid JSON");
  }
}

export function registerAgentEventsRoute(app: FastifyInstance, deps: AgentEventsDeps): void {
  app.post(
    "/v1/agent/events",
    { config: { rateLimit: EVENTS_RATE_LIMIT } },
    async (request, reply) => {
      const { items } = parseOrThrow(BodySchema, parseBeaconBody(request.body));
      const sessionIds = items.map((i) => i.sessionId);
      const [foreign] = await rowsOf<{ id: string }>(
        deps.pool,
        `SELECT id FROM public.agent_sessions
         WHERE id = ANY($1::uuid[]) AND account_id IS NOT NULL
           AND account_id IS DISTINCT FROM $2::uuid LIMIT 1`,
        [sessionIds, await viewerOf(request)],
      );
      if (foreign) throw sessionNotFound(foreign.id);
      // A page sends its last events as it closes, which may be after its conversation or account was
      // deleted. With accounts on those are dropped, so that nothing is left behind.
      await deps.pool.query(
        `WITH known AS (
           SELECT id FROM public.agent_sessions WHERE id = ANY($1::uuid[]) FOR KEY SHARE)
         INSERT INTO public.agent_events (session_id, kind, payload)
         SELECT t.session_id, t.kind, t.payload::jsonb
         FROM unnest($1::uuid[], $2::text[], $3::text[]) AS t(session_id, kind, payload)
         WHERE NOT $4::boolean OR t.session_id IN (SELECT id FROM known)`,
        [
          sessionIds,
          items.map((i) => i.kind),
          items.map((i) => JSON.stringify({ areaId: i.areaId, ...i.payload })),
          request.server.accountSessions !== undefined,
        ],
      );
      reply.status(202).send({ accepted: items.length });
    },
  );
}
