import type { DbPool } from "../../db.js";
import { rowsOf } from "../../db.js";
import type { CommutePathHop } from "../../domain/transit/commute.js";

interface StationNameRow {
  readonly stationGroupId: string;
  readonly nameEn: string;
  readonly nameJa: string;
}

interface RailLineNameRow {
  readonly railLineId: string;
  readonly nameEn: string | null;
}

export interface StationName {
  readonly nameEn: string;
  readonly nameJa: string;
}

export interface NameLookups {
  readonly stationNames: ReadonlyMap<string, StationName>;
  readonly lineNames: ReadonlyMap<string, string>;
}

export async function loadNameLookups(pool: DbPool): Promise<NameLookups> {
  const [stationRows, lineRows] = await Promise.all([
    rowsOf<StationNameRow>(
      pool,
      `SELECT station_group_id AS "stationGroupId", name_en AS "nameEn", name_ja AS "nameJa" FROM public.station_groups`,
    ),
    rowsOf<RailLineNameRow>(
      pool,
      `SELECT rail_line_id AS "railLineId", name_en AS "nameEn" FROM public.rail_lines`,
    ),
  ]);

  const stationNames = new Map<string, StationName>(
    stationRows.map((row) => [row.stationGroupId, { nameEn: row.nameEn, nameJa: row.nameJa }]),
  );
  const lineNames = new Map<string, string>(
    lineRows
      .filter((row): row is RailLineNameRow & { nameEn: string } => row.nameEn !== null)
      .map((row) => [row.railLineId, row.nameEn]),
  );

  return { stationNames, lineNames };
}

export function resolvePathNames(
  path: readonly CommutePathHop[],
  lookups: NameLookups,
): CommutePathHop[] {
  return path.map((hop) => {
    const station = lookups.stationNames.get(hop.stationGroupId);
    const lineName =
      hop.lineName === null ? null : (lookups.lineNames.get(hop.lineName) ?? hop.lineName);

    return {
      stationGroupId: hop.stationGroupId,
      nameEn: station?.nameEn ?? hop.stationGroupId,
      nameJa: station?.nameJa ?? hop.stationGroupId,
      lineName,
    };
  });
}
