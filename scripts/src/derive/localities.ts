import type { Pool } from "pg";

import { withTransaction } from "../lib/db.js";
import { applyLocalityRent } from "./locality-rent.js";
import { computeLocalityMetrics } from "./locality-metrics.js";
import { assignSampleStations, replaceSamples } from "./locality-samples.js";
import { runWalkCatchments } from "./walk-catchments.js";
import type { StepResult } from "./types.js";

export function sufficiencyScore(value: number, target: number): number {
  return Math.min(100, (100 * Math.log1p(Math.max(0, value))) / Math.log1p(target));
}

async function assertLocalitiesImported(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM localities",
  );
  if (Number(rows[0]?.count ?? 0) === 0) {
    throw new Error(
      "derive/localities: no locality boundaries are imported. Run `pnpm data:prepare` and `pnpm import:localities` first.",
    );
  }
}

export async function runLocalitiesStep(pool: Pool): Promise<StepResult> {
  const start = Date.now();
  await assertLocalitiesImported(pool);
  const rowsWritten = await withTransaction(pool, async (client) => {
    await replaceSamples(client);
    await assignSampleStations(client);

    // The samples were rebuilt above in this transaction, so the network step runs here.
    const walk = await runWalkCatchments(client);
    console.log(
      `derive/localities: walk catchments ${walk.method}: ${String(walk.networkSamples)}/${String(walk.samples)} samples, ` +
        `${String(walk.poiLinks)} poi links, graph ${String(walk.graphNodes)} nodes / ${String(walk.graphEdges)} edges, ` +
        `${String(walk.skippedPois)} pois >100 m from a street`,
    );

    const metricsWritten = await computeLocalityMetrics(client);
    await applyLocalityRent(client);
    return metricsWritten;
  });
  return { name: "localities", rowsWritten, durationMs: Date.now() - start };
}
