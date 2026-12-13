import type { Pool, PoolClient } from "pg";

import { CATCHMENT_RADIUS_M, ROAD_RAIL_BUFFER_M } from "@tokyo/shared";

import { withTransaction } from "../lib/db.js";
import {
  assertColumnsPopulated,
  assertRentSourcePopulatedForRankableStations,
} from "./prerequisites.js";
import type { StepOutput } from "./types.js";

const NORMALIZED_METRICS = [
  { target: "norm_amenity_supermarket", source: "amenity_supermarket_equiv" },
  {
    target: "norm_amenity_restaurant",
    source: "(restaurant_count + cafe_count)::double precision",
  },
  { target: "norm_quietness", source: "quietness_raw" },
  { target: "norm_amenity_convenience", source: "convenience_count::double precision" },
  {
    target: "norm_amenity_cuisine_variety",
    source: "cuisine_variety_count::double precision",
  },
  { target: "norm_green_space", source: "green_space_share" },
  { target: "norm_amenity_late_night", source: "late_night_count::double precision" },
  { target: "norm_amenity_health", source: "health_count::double precision" },
] as const;

const REQUIRED_COLUMNS = [
  "amenity_supermarket_equiv",
  "restaurant_count",
  "cafe_count",
  "quietness_raw",
  "convenience_count",
  "cuisine_variety_count",
  "late_night_count",
  "health_count",
  "green_space_share",
];

function buildMinMaxNormalizationSql(): string {
  const baseColumns = NORMALIZED_METRICS.map(({ target, source }) => `${source} AS src_${target}`);
  const boundColumns = NORMALIZED_METRICS.map(
    ({ target }) => `MIN(src_${target}) AS min_${target}, MAX(src_${target}) AS max_${target}`,
  );
  const normalizedColumns = NORMALIZED_METRICS.map(
    ({ target }) => `CASE WHEN bd.max_${target} = bd.min_${target} THEN 50
            ELSE LEAST(100, GREATEST(0,
              (b.src_${target} - bd.min_${target}) / (bd.max_${target} - bd.min_${target}) * 100))
          END AS ${target}`,
  );
  const assignments = NORMALIZED_METRICS.map(({ target }) => `${target} = n.${target}`);

  return `
      WITH base AS (
        SELECT station_group_id, ${baseColumns.join(",\n          ")}
        FROM neighborhood_metrics
      ),
      bounds AS (
        SELECT ${boundColumns.join(",\n          ")}
        FROM base
      ),
      normalized AS (
        SELECT b.station_group_id, ${normalizedColumns.join(",\n          ")}
        FROM base b CROSS JOIN bounds bd
      )
      UPDATE neighborhood_metrics nm
      SET ${assignments.join(",\n        ")}
      FROM normalized n
      WHERE nm.station_group_id = n.station_group_id
    `;
}

const STAMP_SOURCE_DATES_SQL = `
  WITH src AS (
    SELECT
      sg.station_group_id,
      sg.source_updated_at AS sg_date,
      (SELECT MAX(p.source_updated_at) FROM pois p
         WHERE ST_DWithin(p.point::geography, sg.point::geography, $1)) AS pois_date,
      (SELECT MAX(za.source_updated_at) FROM zoning_areas za
         WHERE ST_Intersects(za.geom, sa.geom)) AS zoning_date,
      (SELECT MAX(mr.source_updated_at) FROM major_roads mr
         WHERE ST_DWithin(mr.geom::geography, sg.point::geography, $1 + $2)) AS road_date,
      (SELECT MAX(rl.source_updated_at) FROM rail_lines rl
         WHERE rl.geom IS NOT NULL
         AND ST_DWithin(rl.geom::geography, sg.point::geography, $1 + $2)) AS rail_date,
      (SELECT MAX(lp.source_updated_at) FROM land_prices lp
         WHERE lp.use_category = 'residential'
         AND ST_DWithin(lp.point::geography, sg.point::geography, $1)) AS land_price_date,
      (SELECT rs.source_updated_at FROM rent_stats rs
         WHERE rs.ward_code = sg.ward_code
         AND rs.source = nm.rent_source
         AND rs.period = nm.rent_source_period
         LIMIT 1) AS rent_date
    FROM station_groups sg
    JOIN station_areas sa ON sa.station_group_id = sg.station_group_id
    JOIN neighborhood_metrics nm ON nm.station_group_id = sg.station_group_id
  )
  UPDATE neighborhood_metrics nm2
  SET source_dates = jsonb_strip_nulls(jsonb_build_object(
    'station_groups', src.sg_date,
    'pois', src.pois_date,
    'zoning_areas', src.zoning_date,
    'major_roads', src.road_date,
    'rail_lines', src.rail_date,
    'land_prices', src.land_price_date,
    'rent_stats', src.rent_date
  ))
  FROM src
  WHERE nm2.station_group_id = src.station_group_id
`;

async function normalizeMetrics(client: PoolClient): Promise<number> {
  const { rowCount } = await client.query(buildMinMaxNormalizationSql());
  return rowCount ?? 0;
}

async function stampSourceDates(client: PoolClient): Promise<void> {
  await client.query(STAMP_SOURCE_DATES_SQL, [CATCHMENT_RADIUS_M, ROAD_RAIL_BUFFER_M]);
}

export async function runNormalizationStep(pool: Pool): Promise<StepOutput> {
  await assertColumnsPopulated(
    pool,
    REQUIRED_COLUMNS,
    "normalization",
    "the full pipeline up through `--only=green-space`",
  );
  await assertRentSourcePopulatedForRankableStations(pool);

  const rowsWritten = await withTransaction(pool, async (client) => {
    const normalizedRows = await normalizeMetrics(client);
    await stampSourceDates(client);
    return normalizedRows;
  });

  return { rowsWritten };
}
