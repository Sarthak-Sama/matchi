import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";

import { createEngine } from "@tokyo/shared";

import { createModelClientFromEnv } from "./agent/model-client.js";
import { createAgentRuntimeGetter } from "./agent/agent-runtime.js";
import { RATE_LIMIT_WINDOW } from "./config.js";
import type { Config } from "./config.js";
import type { DbPool, ReadPool } from "./db.js";
import type { TransitGraphs } from "./domain/transit/graph.js";
import { registerErrorHandler } from "./error-handler.js";
import { ApiError } from "./errors.js";
import { registerAgentRoute } from "./routes/agent.js";
import { registerAgentAreaProfileRoute } from "./routes/agent-area-profile.js";
import { registerAgentDirectRoute } from "./routes/agent-direct.js";
import { registerAgentEventsRoute } from "./routes/agent-events.js";
import { registerDataStatusRoute } from "./routes/data-status.js";
import { registerHealthRoute } from "./routes/health.js";
import { registerNeighborhoodRoute } from "./routes/neighborhoods.js";
import { registerLocalityRoute } from "./routes/localities.js";
import { registerOptimizeRoute } from "./routes/optimize.js";
import { registerPlacesRoute } from "./routes/places.js";
import { registerStationsRoute } from "./routes/stations.js";

export interface AppDeps {
  config: Config;
  pool: DbPool;
  agentReadPool?: ReadPool;
  graphs: TransitGraphs;
  /** How long the entrypoint spent loading `graphs`, for the cold-start report. */
  graphMs?: number;
}

const REQUEST_ID_HEADER = "x-request-id";

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: deps.config.LOG_LEVEL },

    requestIdHeader: REQUEST_ID_HEADER,
    genReqId: () => randomUUID(),
    trustProxy: deps.config.TRUST_PROXY,
  });

  void app.register(helmet, {
    crossOriginResourcePolicy: { policy: "cross-origin" },

    contentSecurityPolicy: false,
  });

  void app.register(cors, {
    origin: deps.config.CORS_ORIGIN,
    methods: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"],
  });

  void app.register(rateLimit, {
    max: deps.config.RATE_LIMIT_MAX,
    timeWindow: RATE_LIMIT_WINDOW,

    errorResponseBuilder: (_request, context) =>
      new ApiError(429, "RATE_LIMITED", `Too many requests. Retry in ${context.after}.`),
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    return payload;
  });

  registerErrorHandler(app);

  void app.register((instance, _opts, done) => {
    registerHealthRoute(instance, { pool: deps.pool });
    registerStationsRoute(instance, deps);
    registerPlacesRoute(instance, deps);
    registerOptimizeRoute(instance, deps);
    registerNeighborhoodRoute(instance, deps);
    registerLocalityRoute(instance, deps);
    registerDataStatusRoute(instance, deps);
    const getAgentRuntime = createAgentRuntimeGetter(deps, createEngine, {
      log: app.log,
      graphMs: deps.graphMs,
    });
    registerAgentDirectRoute(instance, { getRuntime: getAgentRuntime, pool: deps.pool, limits: deps.config });
    registerAgentRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      limits: deps.config,
      model: createModelClientFromEnv(),
      queryAreasEnabled: deps.config.AGENT_QUERY_AREAS && deps.agentReadPool !== undefined,
      agentReadPool: deps.agentReadPool,
    });
    registerAgentEventsRoute(instance, { pool: deps.pool });
    registerAgentAreaProfileRoute(instance, { getRuntime: getAgentRuntime });
    done();
  });

  return app;
}
