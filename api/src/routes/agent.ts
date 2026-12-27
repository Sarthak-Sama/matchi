import type { AgentStreamEvent } from "@tokyo/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { findReplay, runTurn } from "../agent/loop.js";
import type { ModelClient } from "../agent/model-client.js";
import type { AgentSession, Lease } from "../agent/session.js";
import { SessionConflictError } from "../agent/session.js";
import { acquireLease, releaseLease, requireSession, viewerOf } from "../agent/session-guard.js";
import { planNote } from "../agent/prompt.js";
import { BusyError, TurnGate, type TurnPass } from "../agent/turn-gate.js";
import { createAgentTools } from "../agent/tools.js";
import type { ToolContext } from "../agent/tool-types.js";
import { turnLimitsFrom, turnTokens } from "../agent/turn.js";
import type { TurnRecord } from "../agent/turn.js";
import { addTokens, enforceDailyLimit, recordUse, settleUse } from "../agent/usage.js";
import type { Use } from "../agent/usage.js";
import type { AgentLimits } from "../config.js";
import type { DbPool, ReadPool } from "../db.js";
import { holdUse, planOf, runtimeFor } from "../homes/entitlements.js";
import { openSse } from "./agent-stream.js";
import { keepMemories } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentRouteDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  limits: AgentLimits;
  model: ModelClient | null;
  queryAreasEnabled: boolean;
  agentReadPool: ReadPool | undefined;
  homesEnabled?: boolean;
}

const TurnBodySchema = z.object({
  sessionId: z.string().min(1).max(100),
  message: z.string().min(1).max(4000),
  turnId: z.uuid().optional(),
});

const TURN_DEADLINE_MS = 60_000;
const LEASE_MARGIN_MS = 15_000;

const TURN_RATE_LIMIT = { max: 20, timeWindow: "1 minute" };

async function recordTurn(
  request: FastifyRequest,
  pool: DbPool,
  sessionId: string,
  record: TurnRecord,
): Promise<void> {
  request.log.info({ turn: record }, "agent turn");
  try {
    // Written after the lease is given back, so the conversation may have been deleted by now.
    await pool.query(
      `INSERT INTO public.agent_events (session_id, kind, payload)
       SELECT id, 'turn', $2::jsonb FROM public.agent_sessions WHERE id = $1::uuid FOR KEY SHARE`,
      [sessionId, JSON.stringify(record)],
    );
  } catch (err) {
    request.log.warn({ err, sessionId }, "agent turn event write failed");
  }
}

async function recordTokens(
  request: FastifyRequest,
  pool: DbPool,
  record: TurnRecord,
): Promise<void> {
  try {
    await addTokens(pool, request.ip, turnTokens(record));
  } catch (err) {
    request.log.warn({ err }, "agent token usage write failed");
  }
}

// Before the lease is given back: once `done` is out, a failed turn must have stopped counting.
async function chargeTurn(run: TurnRun, record: TurnRecord | undefined): Promise<void> {
  const { request, deps, held } = run;
  const isAnswered = record?.outcome === "ok" && !record.replayed && run.isSaved();
  const use: Use = {
    kind: "turn",
    units: isAnswered ? 1 : 0,
    tokens: record === undefined ? 0 : Math.round(turnTokens(record)),
    yen: record?.costYen ?? 0,
  };
  try {
    if (held === null) await recordUse(deps.pool, await viewerOf(request), use);
    else await settleUse(deps.pool, held, use);
  } catch (err) {
    request.log.warn({ err }, "agent usage ledger write failed");
  }
}

async function acquireTurnSession(
  deps: AgentRouteDeps,
  runtime: AgentRuntime,
  request: FastifyRequest,
  sessionId: string,
  turnId: string | undefined,
): Promise<{ session: AgentSession; lease: Lease; held: string | null }> {
  const viewer = await viewerOf(request);
  const ttlMs = TURN_DEADLINE_MS + LEASE_MARGIN_MS;
  const lease = await acquireLease(runtime.sessions, sessionId, ttlMs, viewer);
  try {
    const session = await requireSession(runtime.sessions, sessionId, viewer);
    if (findReplay(session.turns, turnId) !== undefined) return { session, lease, held: null };
    await enforceDailyLimit(deps.pool, deps.limits, request.ip, "turn");
    return { session, lease, held: await holdUse(request, deps.pool, "turn") };
  } catch (err) {
    await releaseLease(runtime.sessions, sessionId, lease, request.log);
    throw err;
  }
}

function toolContextOf(
  deps: AgentRouteDeps,
  runtime: AgentRuntime,
  session: AgentSession,
  onError: (err: unknown) => void,
): ToolContext {
  return {
    ...(deps.homesEnabled && runtime.homes ? { homes: runtime.homes } : {}),
    onError,
    session,
    features: runtime.features,
    computeAnchorTimes: runtime.computeAnchorTimes,
    computeRouteFacts: runtime.computeRouteFacts,
    pool: deps.pool,
    queryAreasEnabled: deps.queryAreasEnabled,
    agentReadPool: deps.agentReadPool,
  };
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
  isSaved: () => boolean;
  // This turn's place under the person's daily limit, or null when they have none.
  held: string | null;
  planNote: string | undefined;
  waitForModel: TurnPass["waitForModel"];
}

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
      toolContext: toolContextOf(deps, runtime, session, (err) =>
        request.log.error({ err, sessionId }, "agent tool failed"),
      ),
      columnComments: runtime.features.columnComments,
      emit: (event: AgentStreamEvent) => {
        if (event.type !== "done") sse.emit(event);
      },
      signal: run.signal,
      onMutated: run.save,
      limits: turnLimitsFrom(deps.limits),
      planNote: run.planNote,
      waitForModel: run.waitForModel,
      onError: (err) => request.log.error({ err, sessionId }, "agent turn failed"),
    });
  } catch (err) {
    request.log.error({ err, sessionId }, "agent turn threw");
  } finally {
    // `done` must follow the save: clients send their next message on `done`, and a serverless instance may freeze once the response ends.
    if (record?.replayed !== true) await run.save();
    await chargeTurn(run, record);
    await releaseLease(runtime.sessions, sessionId, run.lease, request.log);
    sse.emit({ type: "done" });
    if (record !== undefined) {
      await recordTurn(request, deps.pool, session.id, record);
      await recordTokens(request, deps.pool, record);
    }
    sse.end();
  }
}

async function enterOrRefuse(
  gate: TurnGate,
  reply: FastifyReply,
  clientAbort: AbortSignal,
): Promise<TurnPass> {
  try {
    return await gate.enter(clientAbort);
  } catch (err) {
    if (err instanceof BusyError) reply.header("retry-after", err.retryAfterSeconds);
    throw err;
  }
}

function replyModelNotConfigured(reply: FastifyReply): FastifyReply {
  const sse = openSse(reply);
  sse.emit({ type: "error", code: "MODEL_NOT_CONFIGURED", message: "no model configured" });
  sse.emit({ type: "done" });
  sse.end();
  return reply;
}

function abortWhenClientCloses(reply: FastifyReply): AbortSignal {
  const abort = new AbortController();
  reply.raw.on("close", () => {
    if (!reply.raw.writableFinished) abort.abort();
  });
  return abort.signal;
}

function createTurnSaver(
  request: FastifyRequest,
  runtime: AgentRuntime,
  session: AgentSession,
  sse: ReturnType<typeof openSse>,
  clientAbort: AbortSignal,
): Pick<TurnRun, "signal" | "save" | "isSaved"> {
  const saveFailed = new AbortController();
  const signal = AbortSignal.any([
    clientAbort,
    saveFailed.signal,
    AbortSignal.timeout(TURN_DEADLINE_MS),
  ]);

  const save = async (): Promise<void> => {
    if (saveFailed.signal.aborted) return;
    try {
      await runtime.sessions.save(session);
    } catch (err) {
      request.log.error(
        { err, sessionId: session.id, conflict: err instanceof SessionConflictError },
        "agent session save failed",
      );
      sse.emit({
        type: "error",
        code: "SESSION_SAVE_FAILED",
        message: "This turn could not be saved; the next message may not see it.",
      });
      saveFailed.abort();
      return;
    }
    await keepMemories(runtime, session, request.log);
  };
  return { signal, save, isSaved: () => !saveFailed.signal.aborted };
}

export function registerAgentRoute(app: FastifyInstance, deps: AgentRouteDeps): void {
  const { queryAreasEnabled, homesEnabled } = deps;
  const areaTools = createAgentTools({ queryAreasEnabled });
  const allTools = createAgentTools({ queryAreasEnabled, homesEnabled });
  const gate = new TurnGate(deps.limits);

  app.post("/v1/agent/turn", { config: { rateLimit: TURN_RATE_LIMIT } }, async (request, reply) => {
    const { sessionId, message, turnId } = parseOrThrow(TurnBodySchema, request.body);
    const { model } = deps;
    if (model === null) return replyModelNotConfigured(reply);

    const clientAbort = abortWhenClientCloses(reply);
    const pass = await enterOrRefuse(gate, reply, clientAbort);
    try {
      const [runtime, plan] = await Promise.all([
        runtimeFor(deps.getRuntime, request),
        planOf(request),
      ]);
      const { session, lease, held } = await acquireTurnSession(
        deps,
        runtime,
        request,
        sessionId,
        turnId,
      );

      const sse = openSse(reply);
      void runAndFinish({
        request,
        deps,
        runtime,
        tools: plan.homes ? allTools : areaTools,
        waitForModel: pass.waitForModel,
        model,
        session,
        lease,
        sessionId,
        message,
        turnId,
        sse,
        ...createTurnSaver(request, runtime, session, sse, clientAbort),
        held,
        planNote:
          plan.limits === null && (plan.homes || !homesEnabled)
            ? undefined
            : planNote({
                homes: homesEnabled ? plan.homes : null,
                homesNeed: plan.homesNeed,
                turnsPerDay: plan.limits?.turn.most ?? null,
              }),
      }).finally(() => pass.leave());
    } catch (err) {
      pass.leave();
      throw err;
    }
    return reply;
  });
}
