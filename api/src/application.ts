import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";

import { createEngine } from "@tokyo/shared";
import { createMailer } from "@tokyo/shared/server";

import { createAgentRuntimeGetter } from "./agent/agent-runtime.js";
import { createMemories } from "./agent/memories.js";
import { createModelClientFromEnv } from "./agent/model-client.js";
import { useAccounts } from "./auth/current-account.js";
import { createStripe, stripeSettings } from "./billing/stripe.js";
import { RATE_LIMIT_WINDOW } from "./config.js";
import type { Config } from "./config.js";
import { warnIfPoolTooLarge } from "./db.js";
import type { DbPool, ReadPool } from "./db.js";
import { registerErrorHandler } from "./error-handler.js";
import { ApiError } from "./errors.js";
import { usePlans } from "./homes/entitlements.js";
import { noteReply } from "./homes/inquiries.js";
import { cardPhotosAllowed } from "./homes/legal-gate.js";
import { noteMail, type ArrivedMail } from "./homes/mail-door.js";
import { createHomesService } from "./homes/view.js";
import { registerAgentRoute } from "./routes/agent.js";
import { registerAgentAreaProfileRoute } from "./routes/agent-area-profile.js";
import { registerAgentDirectRoute } from "./routes/agent-direct.js";
import { registerAgentHomesRoute } from "./routes/agent-homes.js";
import { registerAgentOutcomeRoute } from "./routes/agent-outcome.js";
import { registerAgentRetentionRoute } from "./routes/agent-retention.js";
import { registerAgentEventsRoute } from "./routes/agent-events.js";
import { registerBillingRoute } from "./routes/billing.js";
import { registerDataStatusRoute } from "./routes/data-status.js";
import { registerHealthRoute } from "./routes/health.js";
import { registerInboundEmailRoute, registerMailDoorRoute } from "./routes/inbound-email.js";
import { registerInquiriesRoute } from "./routes/inquiries.js";
import { registerMeRoute } from "./routes/me.js";
import { registerNeighborhoodRoute } from "./routes/neighborhoods.js";
import { registerNotificationsRoute, registerUnsubscribe } from "./routes/notifications.js";
import { registerLocalityRoute } from "./routes/localities.js";
import { registerMemoriesRoute } from "./routes/memories.js";
import { registerOptimizeRoute } from "./routes/optimize.js";
import { registerPlacesRoute } from "./routes/places.js";
import { registerMySavedRoute, registerSavedRoute } from "./routes/saved.js";
import { registerStationsRoute } from "./routes/stations.js";
import { registerTasteRoute } from "./routes/taste.js";
import { registerWatchesRoute } from "./routes/watches.js";
import type { TransitGraphs } from "@tokyo/shared";

export interface AppDeps {
  config: Config;
  pool: DbPool;
  agentReadPool?: ReadPool;
  graphs: TransitGraphs;
  graphMs?: number;
}

const REQUEST_ID_HEADER = "x-request-id";

export function buildApp(deps: AppDeps): FastifyInstance {
  warnIfPoolTooLarge(deps.config);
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
    credentials: deps.config.ACCOUNTS_ENABLED,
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

  // Settled before the first request. A record added or removed counts from the next start.
  const homesConfig = { ...deps.config };
  app.addHook("onReady", async () => {
    homesConfig.CARD_PHOTOS = await cardPhotosAllowed(deps.pool, deps.config.CARD_PHOTOS).catch(
      (error: unknown) => {
        app.log.error({ err: error }, "homes.card_photos_check_failed");
        return "off" as const;
      },
    );
    if (homesConfig.CARD_PHOTOS !== deps.config.CARD_PHOTOS) {
      app.log.warn("CARD_PHOTOS=preview is off: legal_clearances has no card_photos record");
    }
  });

  if (deps.config.ACCOUNTS_ENABLED) {
    void app.register(async (instance) => {
      // Loaded only when used: the sign-in library adds a quarter of a second to a cold start.
      const { createAuth, registerAuthRoutes } = await import("./auth/auth.js");
      const mailer = createMailer(deps.config);
      const auth = createAuth({ config: deps.config, pool: deps.pool, mailer, log: app.log });
      useAccounts(app, auth);
      registerAuthRoutes(instance, auth, deps.config);
    });
  }

  if (deps.config.ACCOUNTS_ENABLED) usePlans(app, deps.pool, deps.config);

  // Also while billing is off, so that those who already pay can cancel.
  const settings = stripeSettings(deps.config);
  if (settings !== null) {
    void app.register(async (instance) => {
      const stripe = await createStripe(settings.secretKey);
      app.decorate("stripe", stripe);
      registerBillingRoute(instance, { pool: deps.pool, stripe, settings, config: deps.config });
    });
  }

  const { MAIL_DOOR_DOMAIN: domain, RESEND_WEBHOOK_SECRET: secret } = deps.config;
  const { MAIL_DOOR_ENABLED: hasDoor, REPLY_READING_ENABLED: readsReplies } = deps.config;
  if ((hasDoor || readsReplies) && domain !== undefined && secret !== undefined) {
    void app.register((instance, _opts, done) => {
      const take = async (mail: ArrivedMail): Promise<void> => {
        if (hasDoor) await noteMail(deps.pool, domain, mail);
        if (readsReplies) await noteReply(deps.pool, deps.config, mail);
      };
      registerInboundEmailRoute(instance, { secret, take });
      if (hasDoor) registerMailDoorRoute(instance, { pool: deps.pool, domain });
      done();
    });
  }

  void app.register((instance, _opts, done) => {
    registerHealthRoute(instance, { pool: deps.pool });
    registerStationsRoute(instance, deps);
    registerPlacesRoute(instance, deps);
    registerOptimizeRoute(instance, deps);
    registerNeighborhoodRoute(instance, deps);
    registerLocalityRoute(instance, deps);
    registerDataStatusRoute(instance, deps);
    const memories = deps.config.ACCOUNTS_ENABLED ? createMemories(deps.pool) : undefined;
    const getAgentRuntime = createAgentRuntimeGetter(deps, createEngine, {
      ...(memories && { memories }),
      log: app.log,
      graphMs: deps.graphMs,
      createHomes: deps.config.HOMES_ENABLED
        ? ({ areas }) =>
            createHomesService({
              pool: deps.pool,
              graphs: deps.graphs,
              config: homesConfig,
              areas: async () => areas,
              log: app.log,
            })
        : undefined,
    });
    registerAgentDirectRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      limits: deps.config,
    });
    registerAgentHomesRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      config: deps.config,
    });
    registerWatchesRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      config: deps.config,
    });
    registerSavedRoute(instance, { getRuntime: getAgentRuntime, pool: deps.pool });
    registerAgentOutcomeRoute(instance, { getRuntime: getAgentRuntime, pool: deps.pool });
    registerAgentRetentionRoute(instance, { pool: deps.pool, cronSecret: deps.config.CRON_SECRET });
    registerAgentRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      limits: deps.config,
      model: createModelClientFromEnv(),
      queryAreasEnabled: deps.config.AGENT_QUERY_AREAS && deps.agentReadPool !== undefined,
      agentReadPool: deps.agentReadPool,
      homesEnabled: deps.config.HOMES_ENABLED,
    });
    registerAgentEventsRoute(instance, { pool: deps.pool });
    // Always: the unsubscribe link in an email already sent has to keep working.
    registerUnsubscribe(instance, deps.pool);
    if (memories) {
      registerNotificationsRoute(instance, {
        pool: deps.pool,
        isSending: deps.config.ALERTS_ENABLED,
      });
      registerMeRoute(instance, {
        getRuntime: getAgentRuntime,
        pool: deps.pool,
        homesEnabled: deps.config.HOMES_ENABLED,
      });
      registerMySavedRoute(instance, { getRuntime: getAgentRuntime, pool: deps.pool });
      registerInquiriesRoute(instance, {
        getRuntime: getAgentRuntime,
        pool: deps.pool,
        config: deps.config,
      });
      registerMemoriesRoute(instance, { pool: deps.pool, memories });
    }
    registerTasteRoute(instance, {
      getRuntime: getAgentRuntime,
      pool: deps.pool,
      config: deps.config,
    });
    registerAgentAreaProfileRoute(instance, { getRuntime: getAgentRuntime, pool: deps.pool });
    done();
  });

  return app;
}
