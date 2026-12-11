import type { PoolClient } from "pg";

import {
  LOCALITY_SAMPLE_COUNT,
  LOCALITY_STATION_LIMIT,
  LOCALITY_STATION_RADIUS_M,
  WALK_DETOUR_FACTOR,
  WALK_SPEED_M_PER_MIN,
} from "@tokyo/shared";

const LOCALITY_STATION_FALLBACK_RADIUS_M = 2500;

export const STATION_WALK_LIMIT_MINUTES = Math.ceil(
  (LOCALITY_STATION_RADIUS_M * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_MIN,
);

const SAMPLES_SQL = `WITH raw_areas AS (
        SELECT l.locality_id,
          COALESCE(
            NULLIF(ST_CollectionExtract(ST_MakeValid(ST_Intersection(l.geom, z.geom)), 3),
              ST_GeomFromText('MULTIPOLYGON EMPTY', 4326)),
            l.geom
          ) AS sample_geom,
          z.geom IS NOT NULL AND NOT ST_IsEmpty(z.geom) AS used_residential_zoning
        FROM localities l
        LEFT JOIN LATERAL (
          SELECT ST_UnaryUnion(ST_Collect(za.geom)) AS geom
          FROM zoning_areas za
          WHERE za.is_residential AND ST_Intersects(za.geom, l.geom)
        ) z ON true
      ), areas AS (
        -- e-Stat localities and residential intersections can be
        -- MultiPolygons. ST_GeneratePoints generates N points per polygon
        -- component, so sample the largest component to guarantee exactly
        -- nine representative points instead of 9*N rows.
        SELECT ra.locality_id, ra.used_residential_zoning, component.geom AS sample_geom
        FROM raw_areas ra
        CROSS JOIN LATERAL (
          SELECT dumped.geom
          FROM ST_Dump(ra.sample_geom) AS dumped
          WHERE GeometryType(dumped.geom) = 'POLYGON'
          ORDER BY ST_Area(dumped.geom::geography) DESC
          LIMIT 1
        ) component
      ), generated AS (
        SELECT locality_id, used_residential_zoning,
          ST_GeneratePoints(sample_geom, $1, 1 + (abs(hashtext(locality_id)::bigint) % 2147483646)::integer) AS points
        FROM areas
        WHERE NOT ST_IsEmpty(sample_geom)
      )
      INSERT INTO locality_samples (locality_id, sample_number, point, used_residential_zoning)
      SELECT locality_id, row_number() OVER (PARTITION BY locality_id ORDER BY (ST_X(point), ST_Y(point)))::smallint,
        point, used_residential_zoning
      FROM generated, LATERAL ST_DumpPoints(points) AS dump
      CROSS JOIN LATERAL (SELECT dump.geom::geometry(Point, 4326) AS point) p
    `;

const UNSERVED_ONLY_FILTER_SQL = `WHERE NOT EXISTS (
           SELECT 1 FROM locality_sample_stations served WHERE served.locality_id = ls.locality_id)`;

function sampleStationsSql(filterSql: string): string {
  return `INSERT INTO locality_sample_stations
        (locality_id, sample_number, station_group_id, walk_distance_m, walk_minutes, station_rank)
       SELECT locality_id, sample_number, station_group_id, distance_m,
         CEIL(distance_m * $1 / $2)::integer, station_rank
       FROM (
         SELECT ls.locality_id, ls.sample_number, sg.station_group_id,
           ST_Distance(ls.point::geography, sg.point::geography) AS distance_m,
           row_number() OVER (
             PARTITION BY ls.locality_id, ls.sample_number
             ORDER BY ls.point <-> sg.point, sg.station_group_id
           )::smallint AS station_rank
         FROM locality_samples ls
         JOIN station_groups sg ON ST_DWithin(ls.point::geography, sg.point::geography, $3)
         ${filterSql}
       ) ranked
       WHERE station_rank <= $4`;
}

const NEARBY_STATIONS_SQL = sampleStationsSql("");
const FALLBACK_STATIONS_SQL = sampleStationsSql(UNSERVED_ONLY_FILTER_SQL);

export async function replaceSamples(client: PoolClient): Promise<void> {
  await client.query("DELETE FROM locality_samples");
  await client.query(SAMPLES_SQL, [LOCALITY_SAMPLE_COUNT]);
}

export async function assignSampleStations(client: PoolClient): Promise<void> {
  await client.query(NEARBY_STATIONS_SQL, [
    WALK_DETOUR_FACTOR,
    WALK_SPEED_M_PER_MIN,
    LOCALITY_STATION_RADIUS_M,
    LOCALITY_STATION_LIMIT,
  ]);
  // Localities with no station in range are kept, with honest long walks; derive/access marks
  // their confidence 'low' (walk beyond the first radius).
  await client.query(FALLBACK_STATIONS_SQL, [
    WALK_DETOUR_FACTOR,
    WALK_SPEED_M_PER_MIN,
    LOCALITY_STATION_FALLBACK_RADIUS_M,
    LOCALITY_STATION_LIMIT,
  ]);
}
