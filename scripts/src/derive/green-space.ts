import type { Pool } from "pg";

import { withTransaction } from "../lib/db.js";
import { assertCatchmentsDerived } from "./prerequisites.js";
import type { StepOutput } from "./types.js";

export async function runGreenSpaceStep(pool: Pool): Promise<StepOutput> {
  await assertCatchmentsDerived(pool);

  const rowsWritten = await withTransaction(pool, async (client) => {
    // Invalid OSM park polygons make ST_Union abort with a TopologyException, so each is made valid first.
    const { rowCount } = await client.query(`
      WITH green_union AS (
        SELECT ST_Union(ST_CollectionExtract(ST_MakeValid(geom), 3)) AS geom
        FROM green_spaces
      ),
      per_station AS (
        SELECT
          sa.station_group_id,
          CASE
            WHEN gu.geom IS NOT NULL AND ST_Intersects(sa.geom, gu.geom)
              THEN LEAST(1.0, GREATEST(0.0,
                ST_Area(ST_Intersection(sa.geom, gu.geom)::geography) / sa.area_sqm))
            ELSE 0.0
          END AS green_space_share
        FROM station_areas sa
        LEFT JOIN green_union gu ON true
      )
      UPDATE neighborhood_metrics nm
      SET green_space_share = p.green_space_share
      FROM per_station p
      WHERE nm.station_group_id = p.station_group_id
    `);

    return rowCount ?? 0;
  });

  return { rowsWritten };
}
