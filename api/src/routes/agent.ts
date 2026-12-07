import type { AgentStreamEvent } from "@tokyo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { PassThrough } from "node:stream";
import { z } from "zod";

import { ApiError } from "../application.js";
import type { TurnRecord } from "../agent/loop.js";
import { findReplay, runTurn } from "../agent/loop.js";
import type { ModelClient } from "../agent/model-client.js";
import { createModelClientFromEnv } from "../agent/model-client.js";
import type { AgentRuntime } from "../agent/runtime.js";
import type { AgentSession } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import type { AgentPool } from "../agent/tools.js";
import { createAgentTools } from "../agent/tools.js";
import { addTokens } from "../agent/usage.js";
import type { DbPool } from "../db.js";
import { acquireLease, enforceDailyLimit, releaseLease } from "./agent-direct.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRouteDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: AgentPool;
  model?: ModelClient | null;
  queryAreasEnabled?: boolean;
  agentReadPool?: AgentPool;
}

const TurnBodySchema = z.object({
  sessionId: z.string().min(1).max(100),
  message: z.string().min(1).max(4000),
  turnId: z.uuid().optional(),
});

export const TURN_DEADLINE_MS = 60_000;
/** Slack on top of the deadline, so the lease outlasts the turn's final save. */
const LEASE_MARGIN_MS = 15_000;

const TURN_RATE_LIMIT = { max: 20, timeWindow: "1 minute" };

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

    const abort = new AbortController();
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) abort.abort();
    });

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
    const saveFailed = new AbortController();
    const signal = AbortSignal.any([
      abort.signal,
      saveFailed.signal,
      AbortSignal.timeout(TURN_DEADLINE_MS),
    ]);

    sendStream();
    // `done` waits for the session save: a client that sends its next message on `done` must read the saved state, and a serverless instance may freeze once the response ends.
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
        request.log.error({ err, sessionId }, "agent turn threw");
      } finally {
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
