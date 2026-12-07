// Repairs station_groups.name_en from the romanization table without re-importing, which would
// cascade through everything that references station groups.
import type { Pool } from "pg";

import { romanizedStationName } from "./import-mlit/station-names.js";
import { runIfMain } from "./lib/cli.js";
import { createPool, withTransaction } from "./lib/db.js";

export interface StationBackfillResult {
  readonly considered: number;
  readonly updated: number;
  readonly alreadyCorrect: number;
}

export async function backfillStationNames(pool: Pool): Promise<StationBackfillResult> {
  const { rows } = await pool.query<{ station_group_id: string; name_ja: string }>(
    `SELECT station_group_id, name_ja FROM station_groups ORDER BY station_group_id`,
  );
  if (rows.length === 0) throw new Error("no station groups found — run import:mlit first");

  const missing = [
    ...new Set(
      rows.filter((r) => romanizedStationName(r.name_ja) === undefined).map((r) => r.name_ja),
    ),
  ];
  if (missing.length > 0) {
    throw new Error(
      `no romanization for ${String(missing.length)} station name(s): ${missing.sort().join(", ")}. ` +
        `Regenerate with pnpm build:station-romanization, or add them to ` +
        `scripts/src/import-mlit/station-romanization-model.json.`,
    );
  }

  const updated = await withTransaction(pool, async (client) => {
    let count = 0;
    for (const row of rows) {
      const { rowCount } = await client.query(
        `UPDATE station_groups SET name_en = $2
          WHERE station_group_id = $1 AND name_en IS DISTINCT FROM $2`,
        [row.station_group_id, romanizedStationName(row.name_ja)],
      );
      count += rowCount ?? 0;
    }
    return count;
  });
  return { considered: rows.length, updated, alreadyCorrect: rows.length - updated };
}

async function main(): Promise<void> {
  if (!process.env["DATABASE_URL"]) {
    throw new Error("DATABASE_URL is required for backfill:station-names");
  }
  const pool = createPool();
  try {
    const result = await backfillStationNames(pool);
    console.log(
      `backfill:station-names — ${String(result.updated)} updated, ` +
        `${String(result.alreadyCorrect)} already correct, ${String(result.considered)} considered`,
    );
  } finally {
    await pool.end();
  }
}

runIfMain(import.meta.url, main);
