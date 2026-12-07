// POST /v1/agent/turn: one agent turn as a server-sent event stream.
import type { AgentStreamEvent } from "@tokyo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { PassThrough } from "node:stream";
import { z } from "zod";

import { ApiError } from "../application.js";
import type { TurnRecord } from "../agent/loop.js";
import { findReplay, runTurn } from "../agent/loop.js";
import type { ModelClient } from "../agent/model-client.js";
import { createModelClientFromEnv } from "../agent/model-client.js";
import type { AgentRuntime, AgentSession } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import type { AgentPool } from "../agent/tools.js";
import { createAgentTools } from "../agent/tools.js";
import { addTokens } from "../agent/usage.js";
import type { DbPool } from "../db.js";
import { acquireLease, enforceDailyLimit, releaseLease } from "./agent-direct.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRouteDeps {
  /** The same getter the direct routes use, so both share one session store. */
  getRuntime: () => Promise<AgentRuntime>;
  pool: AgentPool;
  /** Undefined: read from env (AGENT_MODEL_*). Null: no model configured. */
  model?: ModelClient | null;
  /** Defaults to process.env.AGENT_QUERY_AREAS === "1". */
  queryAreasEnabled?: boolean;
  /** Single-connection pool on the read-only agent role; query_areas stays off without it. */
  agentReadPool?: AgentPool;
}

const TurnBodySchema = z.object({
  sessionId: z.string().min(1).max(100),
  message: z.string().min(1).max(4000),
  /** Client-chosen per message; a retry of an answered turn replays its reply. */
  turnId: z.uuid().optional(),
});

/** No turn runs longer than this; the abort reaches the model calls. */
export const TURN_DEADLINE_MS = 60_000;
/** Slack on top of the deadline, so the lease outlasts the turn's final save. */
const LEASE_MARGIN_MS = 15_000;

/** Lower than the global ceiling: every turn costs model calls. */
const TURN_RATE_LIMIT = { max: 20, timeWindow: "1 minute" };

/** Logged, then stored as one agent_events row. A failed write only logs: the turn already answered. */
async function recordTurn(
  request: FastifyRequest,
  pool: AgentPool,
  sessionId: string,
  record: TurnRecord,
): Promise<void> {
  request.log.info({ turn: record }, "agent turn");
  try {
    await pool.query(
      "INSERT INTO public.agent_events (session_id, kind, payload) VALUES ($1, 'turn', $2)",
      [sessionId, JSON.stringify(record)],
    );
  } catch (err) {
    request.log.warn({ err, sessionId }, "agent turn event write failed");
  }
}

function totalTokens(record: TurnRecord): number {
  return record.modelCalls.reduce(
    (sum, call) => sum + (call.promptTokens ?? 0) + (call.completionTokens ?? 0),
    0,
  );
}

/** Adds the turn's tokens to the day's budget. Best effort: the turn already answered. */
async function recordTokens(
  request: FastifyRequest,
  pool: DbPool,
  record: TurnRecord,
): Promise<void> {
  try {
    await addTokens(pool, request.ip, totalTokens(record));
  } catch (err) {
    request.log.warn({ err }, "agent token usage write failed");
  }
}

export function formatSse(event: AgentStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function registerAgentRoute(app: FastifyInstance, deps: AgentRouteDeps): void {
  const model = deps.model === undefined ? createModelClientFromEnv() : deps.model;
  const queryAreasEnabled =
    (deps.queryAreasEnabled ?? process.env["AGENT_QUERY_AREAS"] === "1") &&
    deps.agentReadPool !== undefined;

  app.post("/v1/agent/turn", { config: { rateLimit: TURN_RATE_LIMIT } }, async (request, reply) => {
    const { sessionId, message, turnId } = parseOrThrow(TurnBodySchema, request.body);

    const stream = new PassThrough();
    const emit = (event: AgentStreamEvent): void => {
      if (!stream.writableEnded) stream.write(formatSse(event));
    };
    const sendStream = (): void => {
      reply
        .status(200)
        .header("content-type", "text/event-stream; charset=utf-8")
        .header("cache-control", "no-cache, no-transform")
        .header("x-accel-buffering", "no")
        .send(stream);
    };

    if (model === null) {
      sendStream();
      emit({ type: "error", code: "MODEL_NOT_CONFIGURED", message: "no model configured" });
      emit({ type: "done" });
      stream.end();
      return reply;
    }

    // Listen for a disconnect before the first await, so one during setup still aborts the turn.
    const abort = new AbortController();
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) abort.abort();
    });

    // Lease, runtime and session errors answer as ordinary JSON errors, like the direct routes.
    const runtime = await deps.getRuntime();
    const lease = await acquireLease(
      runtime.sessions,
      sessionId,
      TURN_DEADLINE_MS + LEASE_MARGIN_MS,
    );
    let session: AgentSession;
    try {
      const found = await runtime.sessions.get(sessionId);
      if (found === undefined)
        throw new ApiError(404, "SESSION_NOT_FOUND", `Unknown session "${sessionId}"`);
      session = found;
      // A replay costs no model call, so it does not count against the day's limit.
      if (findReplay(session.turns, turnId) === undefined)
        await enforceDailyLimit(deps.pool, request.ip, "turn");
    } catch (err) {
      await releaseLease(runtime.sessions, sessionId, lease, request.log);
      throw err;
    }

    const tools = createAgentTools(() => Object.keys(runtime.features.params.layoutAreaSqm), {
      queryAreasEnabled,
    });
    // Stops the turn when a save fails mid-way: more model calls would only add to what cannot be saved.
    const saveFailed = new AbortController();
    const signal = AbortSignal.any([
      abort.signal,
      saveFailed.signal,
      AbortSignal.timeout(TURN_DEADLINE_MS),
    ]);

    sendStream();
    // runTurn ends with `done`. It is held back until the session is saved, so
    // a client that sends its next message on `done` reads the saved state,
    // and the save finishes before the response ends (a serverless instance
    // may be frozen once it has). The save runs on every path: success, error,
    // abort and fallback; tools may have changed the engine on any of them.
    // It also runs after each round that changed the engine, so a killed
    // function loses at most the round in flight.
    const save = async (): Promise<void> => {
      if (saveFailed.signal.aborted) return;
      try {
        await runtime.sessions.save(session);
      } catch (err) {
        request.log.error(
          { err, sessionId, conflict: err instanceof SessionConflictError },
          "agent session save failed",
        );
        emit({
          type: "error",
          code: "SESSION_SAVE_FAILED",
          message: "This turn could not be saved; the next message may not see it.",
        });
        saveFailed.abort();
      }
    };
    const turnEmit = (event: AgentStreamEvent): void => {
      if (event.type !== "done") emit(event);
    };
    void (async () => {
      let record: TurnRecord | undefined;
      try {
        record = await runTurn({
          traceId: request.id,
          message,
          ...(turnId !== undefined ? { turnId } : {}),
          model,
          tools,
          toolContext: {
            session,
            features: runtime.features,
            computeAnchorTimes: runtime.computeAnchorTimes,
            computeRouteFacts: runtime.computeRouteFacts,
            pool: deps.pool,
            queryAreasEnabled,
            ...(deps.agentReadPool ? { agentReadPool: deps.agentReadPool } : {}),
          },
          columnComments: runtime.features.columnComments,
          emit: turnEmit,
          signal,
          onMutated: save,
          onError: (err) => request.log.error({ err, sessionId }, "agent turn failed"),
        });
      } catch (err) {
        // runTurn reports its own failures as events; this is a last resort.
        request.log.error({ err, sessionId }, "agent turn threw");
      } finally {
        // A replayed turn changed nothing; a failed mid-turn save already reported itself.
        if (record?.replayed !== true) await save();
        await releaseLease(runtime.sessions, sessionId, lease, request.log);
        emit({ type: "done" });
        if (record !== undefined) {
          await recordTurn(request, deps.pool, session.id, record);
          await recordTokens(request, deps.pool, record);
        }
        stream.end();
      }
    })();
    return reply;
  });
}
