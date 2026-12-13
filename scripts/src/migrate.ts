import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Pool } from "pg";

import { requireDatabaseUrl, runIfMain } from "./lib/cli.js";
import { withPool, withTransaction } from "./lib/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../db/migrations");

async function ensureMigrationsTable(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

export const DEFAULT_AGENT_SCHEMA = "agent";

export function substituteMigrationVariables(sql: string, agentSchema: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(agentSchema)) {
    throw new Error(`migrate: agent schema "${agentSchema}" is not a plain lower-case identifier`);
  }
  return sql.replaceAll(':"agent_schema"', `"${agentSchema}"`);
}

async function listMigrationFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir);
  return entries.filter((name) => name.endsWith(".sql")).sort((a, b) => a.localeCompare(b));
}

async function listAppliedFilenames(pool: Pool): Promise<Set<string>> {
  const { rows } = await pool.query<{ filename: string }>("SELECT filename FROM schema_migrations");
  return new Set(rows.map((row) => row.filename));
}

async function applyPending(
  pool: Pool,
  pending: readonly string[],
  agentSchema: string,
  dryRun: boolean,
): Promise<void> {
  for (const file of pending) {
    if (dryRun) {
      console.log(`would apply ${file}`);
      continue;
    }

    const sql = substituteMigrationVariables(
      await readFile(path.join(MIGRATIONS_DIR, file), "utf8"),
      agentSchema,
    );
    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
    });
    console.log(`applied ${file}`);
  }
}

export async function runMigrations(options: {
  dryRun: boolean;
  agentSchema?: string;
}): Promise<void> {
  const agentSchema = options.agentSchema ?? DEFAULT_AGENT_SCHEMA;
  await withPool(async (pool) => {
    await ensureMigrationsTable(pool);

    const files = await listMigrationFiles(MIGRATIONS_DIR);
    const applied = await listAppliedFilenames(pool);
    const pending = files.filter((file) => !applied.has(file));

    if (pending.length === 0) {
      console.log("up to date");
      return;
    }
    await applyPending(pool, pending, agentSchema, options.dryRun);
  });
}

async function main(): Promise<void> {
  requireDatabaseUrl("pnpm db:migrate");

  const dryRun = process.argv.includes("--dry-run");
  await runMigrations({ dryRun });
}

runIfMain(import.meta.url, main);
