import type { Confidence } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { inChunks } from "../lib/chunks.js";

export const GTFS_SOURCE = "gtfs";
export const FALLBACK_SOURCE = "mlit-topology";

const RIDE_EDGE_INSERT_CHUNK = 500;

export interface NewRideEdge {
  readonly fromStationGroupId: string;
  readonly toStationGroupId: string;
  readonly railLineId: string;
  readonly edgeType: "ride";
  readonly peakTravelMinutes: number;
  readonly offpeakTravelMinutes: number;
  readonly peakWaitMinutes: number;
  readonly offpeakWaitMinutes: number;
  readonly confidence: Confidence;
}

// Two stops of one merged station can yield the same edge twice, and one INSERT cannot touch a row twice.
function lastEdgePerKey(edges: readonly NewRideEdge[]): NewRideEdge[] {
  const byKey = new Map<string, NewRideEdge>();
  for (const edge of edges) {
    byKey.set(
      `${edge.fromStationGroupId}\u0000${edge.toStationGroupId}\u0000${edge.railLineId}`,
      edge,
    );
  }
  return [...byKey.values()];
}

export async function writeRideEdges(
  client: PoolClient,
  source: string,
  sourceUpdatedAt: Date | null,
  edges: readonly NewRideEdge[],
): Promise<number> {
  await inChunks(lastEdgePerKey(edges), RIDE_EDGE_INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO rail_edges
         (from_station_group_id, to_station_group_id, rail_line_id, edge_type,
          peak_travel_minutes, offpeak_travel_minutes, peak_wait_minutes, offpeak_wait_minutes,
          confidence, source, source_updated_at)
       SELECT e.from_id, e.to_id, e.line_id, 'ride',
              e.peak_travel, e.offpeak_travel, e.peak_wait, e.offpeak_wait,
              e.confidence, $9::text, $10::timestamptz
       FROM unnest($1::text[], $2::text[], $3::text[], $4::float8[], $5::float8[],
                   $6::float8[], $7::float8[], $8::text[])
         AS e(from_id, to_id, line_id, peak_travel, offpeak_travel, peak_wait, offpeak_wait, confidence)
       ON CONFLICT (from_station_group_id, to_station_group_id, rail_line_id, edge_type)
       DO UPDATE SET
         peak_travel_minutes = EXCLUDED.peak_travel_minutes,
         offpeak_travel_minutes = EXCLUDED.offpeak_travel_minutes,
         peak_wait_minutes = EXCLUDED.peak_wait_minutes,
         offpeak_wait_minutes = EXCLUDED.offpeak_wait_minutes,
         confidence = EXCLUDED.confidence,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [
        chunk.map((e) => e.fromStationGroupId),
        chunk.map((e) => e.toStationGroupId),
        chunk.map((e) => e.railLineId),
        chunk.map((e) => e.peakTravelMinutes),
        chunk.map((e) => e.offpeakTravelMinutes),
        chunk.map((e) => e.peakWaitMinutes),
        chunk.map((e) => e.offpeakWaitMinutes),
        chunk.map((e) => e.confidence),
        source,
        sourceUpdatedAt,
      ],
    );
  });

  await client.query(
    `DELETE FROM rail_edges
     WHERE edge_type = 'ride'
       AND source = $4
       AND NOT EXISTS (
         SELECT 1 FROM unnest($1::text[], $2::text[], $3::text[]) AS seen(from_id, to_id, line_id)
         WHERE seen.from_id = rail_edges.from_station_group_id
           AND seen.to_id = rail_edges.to_station_group_id
           AND seen.line_id = rail_edges.rail_line_id
       )`,
    [
      edges.map((e) => e.fromStationGroupId),
      edges.map((e) => e.toStationGroupId),
      edges.map((e) => e.railLineId),
      source,
    ],
  );

  return edges.length;
}
