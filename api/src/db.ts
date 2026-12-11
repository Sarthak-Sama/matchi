import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";
import type { QueryResult, QueryResultRow } from "pg";

import { databaseSslFor } from "@tokyo/shared/server";

import type { Config } from "./config.js";

const SLOW_QUERY_THRESHOLD_MS = 500;
const CONNECTION_TIMEOUT_MS = 5_000;
const STATEMENT_TIMEOUT_MS = 10_000;

export interface DbPool {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

export interface ReadPool extends DbPool {
  connect(): Promise<{
    query(text: string, params?: unknown[]): Promise<unknown>;
    release(): void;
  }>;
}

export interface QueryLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
}

export function createPool(
  databaseUrl: string,
  options: { maxConnections: number; idleTimeoutMs: number },
): Pool {
  const pool = new Pool({
    connectionString: databaseUrl,

    ssl: databaseSslFor(databaseUrl),
    max: options.maxConnections,
    idleTimeoutMillis: options.idleTimeoutMs,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: STATEMENT_TIMEOUT_MS,
  });

  // On Vercel Fluid Compute, close idle connections before an instance is
  // suspended. Outside Vercel this only installs a harmless pool listener.
  attachDatabasePool(pool);
  return pool;
}

/** Production on a direct (non-pooler) Neon host with more than the 2 connections it allows each instance. */
export function warnIfPoolTooLarge(config: Config): void {
  if (config.NODE_ENV !== "production" || config.DATABASE_POOL_MAX <= 2) return;
  if (config.DATABASE_URL.includes("-pooler")) return;
  console.warn(
    `DATABASE_POOL_MAX is ${String(config.DATABASE_POOL_MAX)} but the database host is not a "-pooler" host; use the pooler URL or set DATABASE_POOL_MAX=2`,
  );
}

// query_areas gets its own single-connection pool on the read-only role, so the
// database, not the SQL guard, is what keeps the model out of private tables.
export function createAgentReadPool(config: Config): Pool | undefined {
  if (!config.AGENT_DATABASE_URL) return undefined;
  return createPool(config.AGENT_DATABASE_URL, {
    maxConnections: 1,
    idleTimeoutMs: config.DATABASE_POOL_IDLE_TIMEOUT_MS,
  });
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  pool: DbPool,
  logger: QueryLogger,
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  const start = Date.now();
  const result = (await pool.query(text, params)) as QueryResult<T>;
  const durationMs = Date.now() - start;
  if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
    logger.warn({ durationMs, query: text }, "slow query");
  }
  return result;
}

export async function rowsOf<Row>(pool: DbPool, sql: string, params?: unknown[]): Promise<Row[]> {
  const result = (await (params === undefined ? pool.query(sql) : pool.query(sql, params))) as {
    rows: Row[];
  };
  return result.rows;
}

const UNDEFINED_TABLE = "42P01";

export async function rowsOrEmptyIfMissing<Row>(
  pool: DbPool,
  sql: string,
  params?: unknown[],
): Promise<Row[]> {
  try {
    return await rowsOf<Row>(pool, sql, params);
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) return [];
    throw error;
  }
}
