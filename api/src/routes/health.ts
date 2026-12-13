import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { DbPool } from "../db.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const packageJsonPath = path.join(dirname, "..", "..", "package.json");
const { version: API_VERSION } = JSON.parse(readFileSync(packageJsonPath, "utf-8")) as {
  version: string;
};

export interface HealthRouteDeps {
  pool: DbPool;
}

interface HealthResponseBody {
  status: "ok" | "degraded";
  uptimeSeconds: number;
  database: { reachable: boolean; latencyMs: number | null };
  version: string;
}

async function probeDatabase(
  pool: DbPool,
  log: FastifyBaseLogger,
): Promise<HealthResponseBody["database"]> {
  const start = Date.now();
  try {
    await pool.query("select 1");
    return { reachable: true, latencyMs: Date.now() - start };
  } catch (err) {
    log.warn({ err }, "health check: database unreachable");
    return { reachable: false, latencyMs: null };
  }
}

export function registerHealthRoute(app: FastifyInstance, deps: HealthRouteDeps): void {
  app.get("/health", async (request, reply) => {
    const database = await probeDatabase(deps.pool, request.log);

    const body: HealthResponseBody = {
      status: database.reachable ? "ok" : "degraded",
      uptimeSeconds: process.uptime(),
      database,
      version: API_VERSION,
    };

    reply.status(database.reachable ? 200 : 503).send(body);
  });
}
