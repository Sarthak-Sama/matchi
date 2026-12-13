import { aliasKey } from "@tokyo/shared";
import type { Anchor, AreaFeatures } from "@tokyo/shared";
import { z } from "zod";

import { rowsOf } from "../db.js";
import {
  escapeLikeWildcards,
  similarityScoreSql,
  STATION_GROUP_MATCH_COLUMNS,
  textMatchSql,
} from "../routes/lib/text-ranking.js";
import { areaById } from "./feature-store.js";
import { areaNames, optionalFields, roundTo } from "./tool-format.js";
import { dailyLifeOf } from "./area-daily-life.js";
import { searchAreas } from "./area-name-match.js";
import { fail, ok } from "./tool-types.js";
import type { ToolContext, ToolDef, ToolResult } from "./tool-types.js";
import { areaTransitFacts, formatAreaTransitFacts } from "./transit-facts.js";

const LOOKUP_LIMIT = 5;

const LOOKUP_STATIONS_SQL = `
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
const LOOKUP_PLACES_SQL = `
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

interface LookupRow {
  kind?: "station" | "poi";
  id: string;
  nameEn: string | null;
  nameJa: string | null;
  category?: string | null;
  lat: number;
  lon: number;
}

const point = (lat: number, lon: number) => ({
  lat: roundTo(lat, 5),
  lon: roundTo(lon, 5),
  label: "WGS84 degrees",
});

function areasByAlias(ctx: ToolContext, query: string): FoundArea[] {
  const key = aliasKey(query);
  if (key === "") return [];
  const found = new Map<string, FoundArea>();
  for (const row of ctx.features.aliases ?? []) {
    if (row.aliasKey !== key || found.has(row.localityId)) continue;
    const area = areaById(ctx.features, row.localityId);
    if (area !== undefined) found.set(row.localityId, { area, via: { alias: row.alias } });
  }
  return [...found.values()].slice(0, LOOKUP_LIMIT);
}

export interface ResolvedPlace {
  from: string;
  station_id?: string;
  place_id?: string;
  name: { untrusted_text: { name_en: string | null; name_ja: string | null } };
}

export async function resolvePlace(
  ctx: ToolContext,
  from: string,
): Promise<{ location: Pick<Anchor, "stationId" | "point">; resolved: ResolvedPlace } | null> {
  const like = escapeLikeWildcards(from);
  let rows = await rowsOf<LookupRow>(ctx.pool, LOOKUP_STATIONS_SQL, [like, 1]);
  if (rows.length === 0) rows = await rowsOf<LookupRow>(ctx.pool, LOOKUP_PLACES_SQL, [like, 1]);
  const row = rows[0];
  if (row === undefined) return null;
  const name = { untrusted_text: { name_en: row.nameEn, name_ja: row.nameJa } };
  if (row.kind === "poi") {
    return {
      location: { point: { lat: row.lat, lon: row.lon } },
      resolved: { from, place_id: row.id, name },
    };
  }
  return { location: { stationId: row.id }, resolved: { from, station_id: row.id, name } };
}

interface FoundArea {
  area: AreaFeatures;
  via?: Record<string, string>;
}

// Empty when no station matches, null when the search itself failed.
async function areasAroundStation(ctx: ToolContext, query: string): Promise<FoundArea[] | null> {
  try {
    const rows = await rowsOf<{ localityId: string; stationNameJa: string }>(
      ctx.pool,
      LOOKUP_STATION_AREAS_SQL,
      [escapeLikeWildcards(query), STATION_AREAS_LIMIT],
    );
    return rows.flatMap((row) => {
      const area = areaById(ctx.features, row.localityId);
      return area === undefined ? [] : [{ area, via: { station: row.stationNameJa } }];
    });
  } catch {
    return null;
  }
}

async function findAreas(ctx: ToolContext, query: string): Promise<FoundArea[] | null> {
  const byName = searchAreas(ctx.features.areas, query, LOOKUP_LIMIT);
  if (byName.length > 0) return byName.map((area) => ({ area }));
  const byAlias = areasByAlias(ctx, query);
  if (byAlias.length > 0) return byAlias;
  return areasAroundStation(ctx, query);
}

const LOOKUP_FAILED = "The search could not be run; try again or use another kind.";

async function lookupAreas(ctx: ToolContext, query: string): Promise<ToolResult> {
  const found = await findAreas(ctx, query);
  if (found === null) return fail("lookup_failed", LOOKUP_FAILED);
  const facts = await areaTransitFacts(
    ctx.pool,
    found.map(({ area }) => area.locality_id),
  );
  const matches = found.map(({ area, via }) => {
    const transit = formatAreaTransitFacts(facts.get(area.locality_id));
    return {
      area_id: area.locality_id,
      ward_code: area.ward_code,
      names: areaNames(area),
      point: point(area.lat, area.lon),
      ...dailyLifeOf(area),
      ...optionalFields(via, (viaValue) => ({ matched_via: viaValue })),
      ...optionalFields(transit, (transitValue) => ({ transit: transitValue })),
    };
  });
  return ok({ kind: "area", matches });
}

const idField = (row: LookupRow) =>
  row.kind === "poi" ? { place_id: row.id } : { station_id: row.id };

async function lookupPlaces(
  ctx: ToolContext,
  kind: "station" | "place",
  query: string,
): Promise<ToolResult> {
  try {
    const sql = kind === "station" ? LOOKUP_STATIONS_SQL : LOOKUP_PLACES_SQL;
    const rows = await rowsOf<LookupRow>(ctx.pool, sql, [escapeLikeWildcards(query), LOOKUP_LIMIT]);
    const matches = rows.map((r) => ({
      kind: r.kind ?? "station",
      ...idField(r),
      names: {
        untrusted_text: { name_en: r.nameEn, name_ja: r.nameJa, category: r.category ?? null },
      },
      point: point(r.lat, r.lon),
    }));
    return ok({ kind, matches });
  } catch {
    return fail("lookup_failed", LOOKUP_FAILED);
  }
}

const LookupInputSchema = z
  .object({ kind: z.enum(["area", "station", "place"]), query: z.string().min(1).max(100) })
  .strict();

export const lookup: ToolDef<typeof LookupInputSchema> = {
  name: "lookup",
  description:
    "Find areas, stations or places by name (English or Japanese). Returns up to 5 matches with ids. " +
    "Every area id, station id or point used in other tools must come from here.",
  schema: LookupInputSchema,
  run({ kind, query }, ctx) {
    if (kind === "area") return lookupAreas(ctx, query);
    return lookupPlaces(ctx, kind, query);
  },
};
