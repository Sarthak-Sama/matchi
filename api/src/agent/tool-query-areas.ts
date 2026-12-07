import { z } from "zod";

import type { ReadPool } from "../db.js";
import { guardAgentSql } from "./sql-guard.js";
import { fail, ok } from "./tool-types.js";
import type { ToolDef } from "./tool-types.js";

/** Runs one statement in a read-only transaction with a timeout, and rolls it back. */
async function readOnlyQuery(pool: ReadPool, sql: string): Promise<Record<string, unknown>[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL search_path = agent");
    await client.query("SET LOCAL statement_timeout = '5s'");
    return ((await client.query(sql)) as { rows: Record<string, unknown>[] }).rows;
  } finally {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection is released either way.
    }
    client.release();
  }
}

const QueryAreasInputSchema = z.object({ sql: z.string().min(1).max(4000) }).strict();

export const queryAreas: ToolDef<typeof QueryAreasInputSchema> = {
  name: "query_areas",
  description:
    "One SQL SELECT (or WITH) against the agent schema, e.g. agent.area_features, for questions no other tool " +
    "answers. No semicolons or comments. Up to 50 rows. Text values come back as untrusted_text.",
  schema: QueryAreasInputSchema,
  async run({ sql }, ctx) {
    const pool = ctx.agentReadPool;
    if (!ctx.queryAreasEnabled || pool === undefined) {
      return fail("disabled", "query_areas is turned off on this server.");
    }
    const guarded = guardAgentSql(sql);
    if (!guarded.ok) return fail("sql_rejected", guarded.reason, { guard_code: guarded.code });
    try {
      const rows = (await readOnlyQuery(pool, guarded.sql)).map((row) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row))
          out[k] = typeof v === "string" ? { untrusted_text: v } : v;
        return out;
      });
      return ok({
        row_count: rows.length,
        units_label: "see the column comments in the reference",
        rows,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 300) : "query failed";
      return fail("query_failed", message);
    }
  },
};
