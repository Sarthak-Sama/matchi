/**
 * Vercel's Fastify preset discovers this conventional entrypoint. It needs a
 * request handler (not the Fastify instance) as the default export.
 */
import { buildApp } from "./application.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { poolWarning } from "./pool-warning.js";
import { reloadGraph } from "./server.js";
import type { FastifyInstance } from "fastify";
import type { IncomingMessage, ServerResponse } from "node:http";

let appPromise: Promise<FastifyInstance> | undefined;

function getApp(): Promise<FastifyInstance> {
  appPromise ??= (async () => {
    const config = loadConfig();
    const pool = createPool(config.DATABASE_URL, {
      maxConnections: config.DATABASE_POOL_MAX,
      idleTimeoutMs: config.DATABASE_POOL_IDLE_TIMEOUT_MS,
    });
    let app: FastifyInstance | undefined;
    try {
      const graphStarted = Date.now();
      const graphs = await reloadGraph(pool);
      app = buildApp({ config, pool, graphs, graphMs: Date.now() - graphStarted });
      const warning = poolWarning(config);
      if (warning !== null) console.warn(warning);
      await app.ready();
      return app;
    } catch (error) {
      await Promise.allSettled([app?.close(), pool.end()]);
      throw error;
    }
  })().catch((error) => {
    // Let the next request retry after a temporary database failure.
    appPromise = undefined;
    throw error;
  });
  return appPromise;
}

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const app = await getApp();
  app.server.emit("request", request, response);
}
