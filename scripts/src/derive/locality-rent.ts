import type { PoolClient } from "pg";

import { CATCHMENT_RADIUS_M, computeLandPriceMultiplier, pickRentStat } from "@tokyo/shared";

import { loadRentStatsByWard, loadWardMedianLandPrice } from "./rent-inputs.js";

interface LocalityLandPriceRow {
  readonly locality_id: string;
  readonly ward_code: string;
  readonly median: string | null;
  readonly count: string;
}

export async function applyLocalityRent(client: PoolClient): Promise<void> {
  const land = await client.query<LocalityLandPriceRow>(
    `
      WITH per_sample AS (
        SELECT ls.locality_id, ls.sample_number,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY lp.price_yen_per_sqm) AS median,
          count(lp.id) AS point_count
        FROM locality_samples ls
        LEFT JOIN land_prices lp ON lp.use_category = 'residential'
          AND ST_DWithin(lp.point::geography, ls.point::geography, $1)
        GROUP BY ls.locality_id, ls.sample_number
      )
      SELECT ps.locality_id, l.ward_code,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY ps.median)::text AS median,
        round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ps.point_count))::text AS count
      FROM per_sample ps JOIN localities l ON l.locality_id=ps.locality_id
      GROUP BY ps.locality_id, l.ward_code`,
    [CATCHMENT_RADIUS_M],
  );
  const wardMedianLandPrice = await loadWardMedianLandPrice(client);
  const rentStatsByWard = await loadRentStatsByWard(client);
  const currentYear = new Date().getFullYear();

  for (const row of land.rows) {
    const choices = rentStatsByWard.get(row.ward_code);
    if (!choices?.length) continue;

    const selected = pickRentStat(choices, { currentYear }).stat;
    const multiplier = computeLandPriceMultiplier({
      catchmentMedianLandPrice: row.median === null ? null : Number(row.median),
      wardMedianLandPrice: wardMedianLandPrice.get(row.ward_code) ?? null,
      pointCount: Number(row.count),
    });

    await client.query(
      `UPDATE locality_metrics SET
         rent_per_sqm_yen=$2, management_fee_yen=$3, land_price_multiplier=$4,
         land_price_point_count=$5, land_price_used_fallback=$6, rent_source=$7, rent_source_period=$8
       WHERE locality_id=$1`,
      [
        row.locality_id,
        selected.rent_per_sqm_yen * selected.market_factor,
        selected.management_fee_yen,
        multiplier.multiplier,
        Number(row.count),
        multiplier.usedFallback,
        selected.source,
        selected.period,
      ],
    );
  }
}
