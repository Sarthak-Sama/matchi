// POST /v1/agent/turn: one agent turn as a server-sent event stream.
import type { AgentStreamEvent } from "@tokyo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { findReplay, runTurn } from "../agent/loop.js";
import type { ModelClient } from "../agent/model-client.js";
import type { AgentSession, Lease } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import { acquireLease, releaseLease, requireSession } from "../agent/session-guard.js";
import { createAgentTools } from "../agent/tools.js";
import type { TurnRecord } from "../agent/turn.js";
import { addTokens, enforceDailyLimit } from "../agent/usage.js";
import type { AgentLimits } from "../config.js";
import type { DbPool, ReadPool } from "../db.js";
import { openSse } from "./agent-stream.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRouteDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  limits: AgentLimits;
  /** Null: no model configured. */
  model: ModelClient | null;
  queryAreasEnabled: boolean;
  /** Single-connection pool on the read-only agent role, for query_areas. */
  agentReadPool: ReadPool | undefined;
}

const TurnBodySchema = z.object({
  sessionId: z.string().min(1).max(100),
  message: z.string().min(1).max(4000),
  /** Client-chosen per message; a retry of an answered turn replays its reply. */
  turnId: z.uuid().optional(),
});

/** No turn runs longer than this; the abort reaches the model calls. */
const TURN_DEADLINE_MS = 60_000;
/** Slack on top of the deadline, so the lease outlasts the turn's final save. */
const LEASE_MARGIN_MS = 15_000;

const TURN_RATE_LIMIT = { max: 20, timeWindow: "1 minute" };

/** Logged, then stored as one agent_events row. A failed write only logs: the turn already answered. */
async function recordTurn(request: FastifyRequest, pool: DbPool, sessionId: string, record: TurnRecord): Promise<void> {
  request.log.info({ turn: record }, "agent turn");
  try {
    await pool.query("INSERT INTO public.agent_events (session_id, kind, payload) VALUES ($1, 'turn', $2)", [
      sessionId,
      JSON.stringify(record),
    ]);
  } catch (err) {
    request.log.warn({ err, sessionId }, "agent turn event write failed");
  }
}

function totalTokens(record: TurnRecord): number {
  return record.modelCalls.reduce((sum, call) => sum + (call.promptTokens ?? 0) + (call.completionTokens ?? 0), 0);
}

/** Adds the turn's tokens to the day's budget. Best effort: the turn already answered. */
async function recordTokens(request: FastifyRequest, pool: DbPool, record: TurnRecord): Promise<void> {
  try {
    await addTokens(pool, request.ip, totalTokens(record));
  } catch (err) {
    request.log.warn({ err }, "agent token usage write failed");
  }
}

/** Leases and loads the session; a failure answers as an ordinary JSON error, like the direct routes. */
async function acquireTurnSession(
  deps: AgentRouteDeps,
  runtime: AgentRuntime,
  request: FastifyRequest,
  sessionId: string,
  turnId: string | undefined,
): Promise<{ session: AgentSession; lease: Lease }> {
  const lease = await acquireLease(runtime.sessions, sessionId, TURN_DEADLINE_MS + LEASE_MARGIN_MS);
  try {
    const session = await requireSession(runtime.sessions, sessionId);
    // A replay costs no model call, so it does not count against the day's limit.
    if (findReplay(session.turns, turnId) === undefined) {
      await enforceDailyLimit(deps.pool, deps.limits, request.ip, "turn");
    }
    return { session, lease };
  } catch (err) {
    await releaseLease(runtime.sessions, sessionId, lease, request.log);
    throw err;
  }
}

interface TurnRun {
  request: FastifyRequest;
  deps: AgentRouteDeps;
  runtime: AgentRuntime;
  tools: ReturnType<typeof createAgentTools>;
  model: ModelClient;
  session: AgentSession;
  lease: Lease;
  sessionId: string;
  message: string;
  turnId: string | undefined;
  signal: AbortSignal;
  sse: ReturnType<typeof openSse>;
  save: () => Promise<void>;
}

/** Runs the turn, streaming its events, then saves, releases the lease and ends the stream. */
async function runAndFinish(run: TurnRun): Promise<void> {
  const { request, deps, runtime, session, sessionId, sse } = run;
  let record: TurnRecord | undefined;
  try {
    record = await runTurn({
      traceId: request.id,
      message: run.message,
      turnId: run.turnId,
      model: run.model,
      tools: run.tools,
      toolContext: {
        session,
        features: runtime.features,
        computeAnchorTimes: runtime.computeAnchorTimes,
        pool: deps.pool,
        queryAreasEnabled: deps.queryAreasEnabled,
        agentReadPool: deps.agentReadPool,
      },
      columnComments: runtime.features.columnComments,
      emit: (event: AgentStreamEvent) => {
        if (event.type !== "done") sse.emit(event);
      },
      signal: run.signal,
      onMutated: run.save,
      onError: (err) => request.log.error({ err, sessionId }, "agent turn failed"),
    });
  } catch (err) {
    // runTurn reports its own failures as events; this is a last resort.
    request.log.error({ err, sessionId }, "agent turn threw");
  } finally {
    // `done` waits for the save, so a client that sends its next message on `done` reads the saved
    // state, and the save finishes before the response ends (a serverless instance may be frozen
    // once it has). A replayed turn changed nothing; a failed mid-turn save already reported itself.
    if (record?.replayed !== true) await run.save();
    await releaseLease(runtime.sessions, sessionId, run.lease, request.log);
    sse.emit({ type: "done" });
    if (record !== undefined) {
      await recordTurn(request, deps.pool, session.id, record);
      await recordTokens(request, deps.pool, record);
    }
    sse.end();
  }
}

export function registerAgentRoute(app: FastifyInstance, deps: AgentRouteDeps): void {
  const tools = createAgentTools({ queryAreasEnabled: deps.queryAreasEnabled });

  app.post("/v1/agent/turn", { config: { rateLimit: TURN_RATE_LIMIT } }, async (request, reply) => {
    const { sessionId, message, turnId } = parseOrThrow(TurnBodySchema, request.body);

    if (deps.model === null) {
      const sse = openSse(reply);
      sse.emit({ type: "error", code: "MODEL_NOT_CONFIGURED", message: "no model configured" });
      sse.emit({ type: "done" });
      sse.end();
      return reply;
    }
    const model = deps.model;

    // Listen for a disconnect before the first await, so one during setup still aborts the turn.
    const abort = new AbortController();
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) abort.abort();
    });

    const runtime = await deps.getRuntime();
    const { session, lease } = await acquireTurnSession(deps, runtime, request, sessionId, turnId);

    // Stops the turn when a save fails mid-way: more model calls would only add to what cannot be saved.
    const saveFailed = new AbortController();
    const signal = AbortSignal.any([abort.signal, saveFailed.signal, AbortSignal.timeout(TURN_DEADLINE_MS)]);

    const sse = openSse(reply);
    // The save runs on every path (success, error, abort, fallback), since tools may have changed the
    // engine on any of them, and after each round that changed it, so a killed function loses at most
    // the round in flight.
    const save = async (): Promise<void> => {
      if (saveFailed.signal.aborted) return;
      try {
        await runtime.sessions.save(session);
      } catch (err) {
        request.log.error({ err, sessionId, conflict: err instanceof SessionConflictError }, "agent session save failed");
        sse.emit({
          type: "error",
          code: "SESSION_SAVE_FAILED",
          message: "This turn could not be saved; the next message may not see it.",
        });
        saveFailed.abort();
      }
    };
    void runAndFinish({
      request,
      deps,
      runtime,
      tools,
      model,
      session,
      lease,
      sessionId,
      message,
      turnId,
      signal,
      sse,
      save,
    });
    return reply;
  });
}
