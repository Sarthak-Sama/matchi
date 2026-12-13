import type { Pool } from "pg";

import type { Config } from "./config.js";
import { createAgentReadPool, createPool } from "./db.js";

export interface DatabasePools {
  readonly pool: Pool;
  readonly agentReadPool: Pool | undefined;
}

export function createDatabasePools(config: Config): DatabasePools {
  return {
    pool: createPool(config.DATABASE_URL, {
      maxConnections: config.DATABASE_POOL_MAX,
      idleTimeoutMs: config.DATABASE_POOL_IDLE_TIMEOUT_MS,
    }),
    agentReadPool: createAgentReadPool(config),
  };
}
