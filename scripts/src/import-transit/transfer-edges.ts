import { WALK_DETOUR_FACTOR, WALK_SPEED_M_PER_MIN } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { inChunks } from "../lib/chunks.js";

// Wider than the station merge radius so that neighbouring stations such as Tokyo and Otemachi connect.
const TRANSFER_WALK_RADIUS_M = 700;
const TRANSFER_INSERT_CHUNK = 500;

export interface TransferEdgePair {
  readonly fromStationGroupId: string;
  readonly toStationGroupId: string;
  readonly walkMinutes: number;
}

function walkMinutes(distanceM: number): number {
  return Math.ceil((distanceM * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_MIN);
}

async function findTransferPairs(client: PoolClient): Promise<TransferEdgePair[]> {
  const { rows } = await client.query<{ from_id: string; to_id: string; distance_m: number }>(
    `SELECT a.station_group_id AS from_id, b.station_group_id AS to_id,
            ST_Distance(a.point::geography, b.point::geography) AS distance_m
     FROM station_groups a
     JOIN station_groups b
       ON a.station_group_id <> b.station_group_id
      AND ST_DWithin(a.point::geography, b.point::geography, $1)`,
    [TRANSFER_WALK_RADIUS_M],
  );
  return rows.map((r) => ({
    fromStationGroupId: r.from_id,
    toStationGroupId: r.to_id,
    walkMinutes: walkMinutes(r.distance_m),
  }));
}

export async function writeTransferEdges(
  client: PoolClient,
  source: string,
  sourceUpdatedAt: Date | null,
): Promise<number> {
  const pairs = await findTransferPairs(client);

  const fromIds = pairs.map((p) => p.fromStationGroupId);
  const toIds = pairs.map((p) => p.toStationGroupId);

  await client.query(
    `DELETE FROM rail_edges
     WHERE edge_type = 'transfer'
       AND from_station_group_id <> to_station_group_id
       AND NOT EXISTS (
         SELECT 1 FROM unnest($1::text[], $2::text[]) AS desired(from_id, to_id)
         WHERE desired.from_id = rail_edges.from_station_group_id
           AND desired.to_id = rail_edges.to_station_group_id
       )`,
    [fromIds, toIds],
  );

  await inChunks(pairs, TRANSFER_INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO rail_edges
         (from_station_group_id, to_station_group_id, rail_line_id, edge_type,
          peak_travel_minutes, offpeak_travel_minutes, peak_wait_minutes, offpeak_wait_minutes,
          confidence, source, source_updated_at)
       SELECT p.from_id, p.to_id, NULL, 'transfer', p.walk_minutes, p.walk_minutes, 0, 0,
              'medium', $4::text, $5::timestamptz
       FROM unnest($1::text[], $2::text[], $3::float8[]) AS p(from_id, to_id, walk_minutes)
       ON CONFLICT (from_station_group_id, to_station_group_id, edge_type)
         WHERE rail_line_id IS NULL
       DO UPDATE SET
         peak_travel_minutes = EXCLUDED.peak_travel_minutes,
         offpeak_travel_minutes = EXCLUDED.offpeak_travel_minutes,
         confidence = EXCLUDED.confidence,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [
        chunk.map((p) => p.fromStationGroupId),
        chunk.map((p) => p.toStationGroupId),
        chunk.map((p) => p.walkMinutes),
        source,
        sourceUpdatedAt,
      ],
    );
  });

  return pairs.length;
}
