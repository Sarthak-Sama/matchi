import type { DbPool } from "../../db.js";
import { rowsOf } from "../../db.js";
import type { DestinationPoint, DijkstraSeed } from "@tokyo/shared";
import { MAX_DESTINATION_WALK_M, WALK_DETOUR_FACTOR, WALK_SPEED_M_PER_MIN } from "@tokyo/shared";

export function walkMinutesForMetres(metres: number): number {
  return Math.ceil((metres * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_MIN);
}

const ACCESS_STATIONS_SQL = `
  SELECT
    sg.station_group_id AS "stationGroupId",
    ST_Distance(sg.point::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) AS "distanceM"
  FROM public.destination_stations sg
  WHERE ST_DWithin(
    sg.point::geography,
    ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
    $3
  )
  ORDER BY "distanceM" ASC
`;

interface AccessStationRow {
  readonly stationGroupId: string;
  readonly distanceM: number;
}

export async function findAccessStations(
  pool: DbPool,
  point: DestinationPoint,
): Promise<DijkstraSeed[]> {
  const rows = await rowsOf<AccessStationRow>(pool, ACCESS_STATIONS_SQL, [
    point.lon,
    point.lat,
    MAX_DESTINATION_WALK_M,
  ]);

  return rows.map((row) => ({
    node: row.stationGroupId,
    walkMinutes: walkMinutesForMetres(row.distanceM),
  }));
}
