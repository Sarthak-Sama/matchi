import { aliasKey, areaProfileOf, romanizedKey } from "@tokyo/shared";
import type { AreaFeatures } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import {
  escapeLikeWildcards,
  similarityScoreSql,
  STATION_GROUP_MATCH_COLUMNS,
  textMatchSql,
} from "../routes/lib/text-ranking.js";
import type { FeatureStore } from "./feature-store.js";

export type AreaDirectory = Pick<FeatureStore, "areas" | "areaIndex" | "aliases">;

export const LOOKUP_LIMIT = 5;

export const LOOKUP_STATIONS_SQL = `
  SELECT
    sg.station_group_id AS id,
    sg.name_en AS "nameEn",
    sg.name_ja AS "nameJa",
    ST_Y(sg.point) AS lat,
    ST_X(sg.point) AS lon
  FROM public.station_groups sg
  WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
  ORDER BY ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} DESC, sg.name_en ASC
  LIMIT $2
`;

const STATION_AREAS_LIMIT = 3;
const STATION_AREAS_RADIUS_M = 800;
const LOOKUP_STATION_AREAS_SQL = `
  WITH best AS (
    SELECT sg.name_ja, sg.point
    FROM public.station_groups sg
    WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
    ORDER BY ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} DESC, sg.name_en ASC
    LIMIT 1
  )
  SELECT l.locality_id AS "localityId", best.name_ja AS "stationNameJa"
  FROM best
  JOIN public.localities l ON ST_DWithin(l.geom::geography, best.point::geography, ${STATION_AREAS_RADIUS_M})
  ORDER BY ST_Distance(l.geom::geography, best.point::geography), l.locality_id
  LIMIT $2
`;

const POI_MATCH_COLUMNS = {
  text: ["p.name", "p.name_en"],
  romanized: ["p.name_en"],
  arrays: ["p.aliases"],
} as const;
export const LOOKUP_PLACES_SQL = `
  SELECT kind, id, "nameEn", "nameJa", category, lat, lon
  FROM (
    SELECT 'station' AS kind, sg.station_group_id AS id, sg.name_en AS "nameEn", sg.name_ja AS "nameJa",
      NULL::text AS category, ST_Y(sg.point) AS lat, ST_X(sg.point) AS lon, 0 AS destination_priority,
      ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} AS score
    FROM public.station_groups sg
    WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
    UNION ALL
    SELECT 'poi' AS kind, 'poi:' || p.id AS id, p.name_en AS "nameEn", p.name AS "nameJa",
      p.category AS category, ST_Y(p.point) AS lat, ST_X(p.point) AS lon,
      CASE WHEN p.category = 'landmark' THEN 0 ELSE 1 END AS destination_priority,
      ${similarityScoreSql(POI_MATCH_COLUMNS, "$1")} AS score
    FROM public.pois p
    WHERE COALESCE(p.name_en, p.name) IS NOT NULL AND ${textMatchSql(POI_MATCH_COLUMNS, "$1")}
  ) matches
  ORDER BY destination_priority ASC, score DESC, "nameEn" ASC
  LIMIT $2
`;

export interface LookupRow {
  kind?: "station" | "poi";
  id: string;
  nameEn: string | null;
  nameJa: string | null;
  category?: string | null;
  lat: number;
  lon: number;
}

export interface FoundArea {
  area: AreaFeatures;
  via?: Record<string, string>;
}

export function areaById(
  directory: Pick<FeatureStore, "areas" | "areaIndex">,
  id: string,
): AreaFeatures | undefined {
  const index = directory.areaIndex.get(id);
  return index === undefined ? undefined : directory.areas[index];
}

export function areaNames(
  area: AreaFeatures | undefined,
): { untrusted_text: Record<string, string | null> } | null {
  if (area === undefined) return null;
  return {
    untrusted_text: {
      name_en: area.name_en,
      name_ja: area.name_ja,
      ward_name_en: area.ward_name_en,
      ward_name_ja: area.ward_name_ja,
    },
  };
}

export const point = (lat: number, lon: number) => ({
  lat: Math.round(lat * 1e5) / 1e5,
  lon: Math.round(lon * 1e5) / 1e5,
  label: "WGS84 degrees",
});

function definedEntries(values: Record<string, number | undefined>): Record<string, number> {
  const defined: Record<string, number> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) defined[key] = value;
  }
  return defined;
}

/** Missing figures are omitted, never 0. */
export function dailyLifeOf(area: AreaFeatures) {
  const profile = areaProfileOf(area);
  const { dailyLife, residents, terrain, buildings, landTrend } = profile;
  const counts = definedEntries({
    daycare: dailyLife.daycare,
    school_primary: dailyLife.schoolPrimary,
    school_secondary: dailyLife.schoolSecondary,
    hospital: dailyLife.hospital,
    library: dailyLife.library,
    gym: dailyLife.gym,
  });
  const census = definedEntries({
    density_per_km2: residents.densityPerKm2,
    persons_per_household: residents.personsPerHousehold,
    share_under_15: residents.shareUnder15,
    share_20_to_39: residents.share20to39,
    share_65_plus: residents.share65Plus,
    share_foreign: residents.shareForeign,
  });

  const out: Record<string, unknown> = {};
  if (Object.keys(counts).length > 0) {
    out["daily_life"] = {
      ...counts,
      within:
        "about a 13-minute walk along streets from typical points in the area (OSM places, median over sample points)",
    };
  }
  if (Object.keys(census).length > 0) out["residents"] = census;
  if (terrain.hilliness !== undefined) {
    out["terrain"] = {
      hilliness: terrain.hilliness,
      typical_slope_pct: terrain.slopeMedianPct,
      steepest_tenth_slope_pct: terrain.slopeP90Pct,
      elevation_m: terrain.elevationM,
      note: "slope of the land (GSI 5 m elevation model), not of a particular street; typical_slope_pct 3 means 3 m of rise per 100 m",
    };
  }
  if (buildings.medianYearBuilt !== undefined) {
    out["building_age"] = {
      level: "ward",
      median_year_built: buildings.medianYearBuilt,
      share_built_before_1981: buildings.shareBefore1981,
      share_built_since_2001: buildings.shareSince2001,
      note: "figure for the whole ward (2023 housing survey), the same for every area in it; not known per area",
    };
  }
  if (landTrend !== undefined) {
    out["land_trend"] = {
      change_1y_pct: landTrend.change1yPct,
      change_5y_pct: landTrend.change5yPct,
      change_10y_pct: landTrend.change10yPct,
      survey_points: landTrend.pointCount,
      from: landTrend.fromNearbyPoints
        ? "nearest survey points outside the area"
        : "survey points inside the area",
      note: "median change of the official residential land price (MLIT 地価公示), not of rents or sale prices",
    };
  }
  return out;
}

export function searchAreas(areas: readonly AreaFeatures[], query: string): AreaFeatures[] {
  const q = query.normalize("NFKC").toLowerCase();
  const qKey = romanizedKey(query);
  const fields = (a: AreaFeatures) =>
    [a.name_en, a.name_ja, a.ward_name_en, a.ward_name_ja].map((s) =>
      (s ?? "").normalize("NFKC").toLowerCase(),
    );
  // English names also compare by romanized key; an empty key (Japanese-only query) must not match everything.
  const keyOf = (name: string | null | undefined) =>
    qKey === "" ? undefined : romanizedKey(name ?? "");
  const scored: { area: AreaFeatures; score: number }[] = [];
  for (const area of areas) {
    const [en, ja, wardEn, wardJa] = fields(area);
    const enKey = keyOf(area.name_en);
    const wardEnKey = keyOf(area.ward_name_en);
    let score = -1;
    if (en === q || ja === q || enKey === qKey) score = 3;
    else if (en!.startsWith(q) || ja!.startsWith(q) || enKey?.startsWith(qKey)) score = 2;
    else if (en!.includes(q) || ja!.includes(q) || enKey?.includes(qKey)) score = 1;
    else if (wardEn!.includes(q) || wardJa!.includes(q) || wardEnKey?.includes(qKey)) score = 0;
    if (score >= 0) scored.push({ area, score });
  }
  scored.sort((a, b) => b.score - a.score || a.area.locality_id.localeCompare(b.area.locality_id));
  return scored.slice(0, LOOKUP_LIMIT).map((s) => s.area);
}

function areasByAlias(directory: AreaDirectory, query: string): FoundArea[] {
  const key = aliasKey(query);
  if (key === "") return [];
  const found = new Map<string, FoundArea>();
  for (const row of directory.aliases) {
    if (row.aliasKey !== key || found.has(row.localityId)) continue;
    const area = areaById(directory, row.localityId);
    if (area !== undefined) found.set(row.localityId, { area, via: { alias: row.alias } });
  }
  return [...found.values()].slice(0, LOOKUP_LIMIT);
}

async function areasAroundStation(
  pool: DbPool,
  directory: AreaDirectory,
  query: string,
): Promise<FoundArea[] | null> {
  try {
    const rows = await rowsOf<{ localityId: string; stationNameJa: string }>(
      pool,
      LOOKUP_STATION_AREAS_SQL,
      [escapeLikeWildcards(query), STATION_AREAS_LIMIT],
    );
    return rows.flatMap((row) => {
      const area = areaById(directory, row.localityId);
      return area === undefined ? [] : [{ area, via: { station: row.stationNameJa } }];
    });
  } catch {
    return null;
  }
}

export async function findAreas(
  pool: DbPool,
  directory: AreaDirectory,
  query: string,
): Promise<FoundArea[] | null> {
  const byName = searchAreas(directory.areas, query);
  if (byName.length > 0) return byName.map((area) => ({ area }));
  const byAlias = areasByAlias(directory, query);
  if (byAlias.length > 0) return byAlias;
  return areasAroundStation(pool, directory, query);
}
