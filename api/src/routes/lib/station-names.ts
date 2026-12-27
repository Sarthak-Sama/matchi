import type { DbPool } from "../../db.js";
import { rowsOf } from "../../db.js";
import type { CommutePathHop } from "../../domain/transit/commute.js";
import { railLineDisplayName, type RailLineRow } from "./rail-line-names.js";

interface StationNameRow {
  readonly stationGroupId: string;
  readonly nameEn: string;
  readonly nameJa: string;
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
      `SELECT station_group_id AS "stationGroupId", name_en AS "nameEn", name_ja AS "nameJa" FROM public.station_groups
       UNION ALL
       SELECT station_group_id, name_en, name_ja FROM public.wider_stations
       WHERE peak_minutes <> '{}'`,
    ),
    rowsOf<RailLineRow>(
      pool,
      `SELECT rail_line_id AS "railLineId", name_en AS "nameEn", name_ja AS "nameJa" FROM public.rail_lines
       UNION ALL
       SELECT rail_line_id, name_en, name_ja FROM public.wider_lines`,
    ),
  ]);

  const stationNames = new Map<string, StationName>(
    stationRows.map((row) => [row.stationGroupId, { nameEn: row.nameEn, nameJa: row.nameJa }]),
  );
  const lineNames = new Map<string, string>(
    lineRows.map((row) => [row.railLineId, railLineDisplayName(row)]),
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
