import type { PoolClient } from "pg";

import type { RentStatRow } from "@tokyo/shared";

export interface WardRentStat extends RentStatRow {
  readonly ward_code: string;
  readonly market_factor: number;
}

export async function loadRentStatsByWard(
  client: PoolClient,
): Promise<Map<string, WardRentStat[]>> {
  const { rows } = await client.query<WardRentStat>(
    "SELECT ward_code, period, source, rent_per_sqm_yen, management_fee_yen, market_factor FROM rent_stats",
  );
  const byWard = new Map<string, WardRentStat[]>();
  for (const row of rows) {
    const stats = byWard.get(row.ward_code) ?? [];
    stats.push(row);
    byWard.set(row.ward_code, stats);
  }
  return byWard;
}

export async function loadWardMedianLandPrice(
  client: PoolClient,
): Promise<Map<string, number | null>> {
  const { rows } = await client.query<{ ward_code: string; median: string | null }>(
    `SELECT ward_code, percentile_cont(0.5) WITHIN GROUP (ORDER BY price_yen_per_sqm)::text AS median
     FROM land_prices WHERE use_category = 'residential' GROUP BY ward_code`,
  );
  return new Map(
    rows.map((row) => [row.ward_code, row.median === null ? null : Number(row.median)]),
  );
}
