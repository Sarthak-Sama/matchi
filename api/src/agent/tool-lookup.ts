import { aliasKey, areaProfileOf, romanizedKey } from "@tokyo/shared";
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
import { areaNames, roundTo } from "./tool-format.js";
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

// Many neighbourhood names people use (下北沢, 自由が丘) are station names, not locality names: fall back to the
// localities containing or within 800 m of the best-matching station.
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

/** The entries of `fields` that have a value. */
function definedFields<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const defined: Partial<T> = {};
  for (const key of Object.keys(fields) as (keyof T)[]) {
    if (fields[key] !== undefined) defined[key] = fields[key];
  }
  return defined;
}

/**
 * Daily-life counts and census figures of an area, so "are there daycares near X" can be answered and
 * grounded. Missing figures are left out, never shown as 0.
 */
function dailyLifeOf(area: AreaFeatures): Record<string, unknown> {
  const { dailyLife, residents, terrain, buildings, landTrend } = areaProfileOf(area);
  const counts = definedFields({
    daycare: dailyLife.daycare,
    school_primary: dailyLife.schoolPrimary,
    school_secondary: dailyLife.schoolSecondary,
    hospital: dailyLife.hospital,
    library: dailyLife.library,
    gym: dailyLife.gym,
  });
  const census = definedFields({
    density_per_km2: residents.densityPerKm2,
    persons_per_household: residents.personsPerHousehold,
    share_under_15: residents.shareUnder15,
    share_20_to_39: residents.share20to39,
    share_65_plus: residents.share65Plus,
    share_foreign: residents.shareForeign,
  });
  const result: Record<string, unknown> = {};
  if (Object.keys(counts).length > 0) {
    result["daily_life"] = {
      ...counts,
      within:
        "about a 13-minute walk along streets from typical points in the area (OSM places, median over sample points)",
    };
  }
  if (Object.keys(census).length > 0) result["residents"] = census;
  if (terrain.hilliness !== undefined) {
    result["terrain"] = {
      hilliness: terrain.hilliness,
      typical_slope_pct: terrain.slopeMedianPct,
      steepest_tenth_slope_pct: terrain.slopeP90Pct,
      elevation_m: terrain.elevationM,
      note: "slope of the land (GSI 5 m elevation model), not of a particular street; typical_slope_pct 3 means 3 m of rise per 100 m",
    };
  }
  if (buildings.medianYearBuilt !== undefined) {
    result["building_age"] = {
      level: "ward",
      median_year_built: buildings.medianYearBuilt,
      share_built_before_1981: buildings.shareBefore1981,
      share_built_since_2001: buildings.shareSince2001,
      note: "figure for the whole ward (2023 housing survey), the same for every area in it; not known per area",
    };
  }
  if (landTrend !== undefined) {
    result["land_trend"] = {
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
  return result;
}

const MATCH_EXACT = 3;
const MATCH_PREFIX = 2;
const MATCH_CONTAINS = 1;
const MATCH_WARD = 0;
const MATCH_NONE = -1;

const normalized = (text: string | null | undefined): string =>
  (text ?? "").normalize("NFKC").toLowerCase();

function matchScore(area: AreaFeatures, q: string, qKey: string): number {
  const en = normalized(area.name_en);
  const ja = normalized(area.name_ja);
  const wardEn = normalized(area.ward_name_en);
  const wardJa = normalized(area.ward_name_ja);
  // English names also compare by romanized key; an empty key (Japanese-only query) must not match everything.
  const useKey = qKey !== "";
  const enKey = useKey ? romanizedKey(area.name_en ?? "") : "";
  const wardEnKey = useKey ? romanizedKey(area.ward_name_en ?? "") : "";
  if (en === q || ja === q || (useKey && enKey === qKey)) return MATCH_EXACT;
  if (en.startsWith(q) || ja.startsWith(q) || (useKey && enKey.startsWith(qKey)))
    return MATCH_PREFIX;
  if (en.includes(q) || ja.includes(q) || (useKey && enKey.includes(qKey))) return MATCH_CONTAINS;
  if (wardEn.includes(q) || wardJa.includes(q) || (useKey && wardEnKey.includes(qKey)))
    return MATCH_WARD;
  return MATCH_NONE;
}

function searchAreas(areas: readonly AreaFeatures[], query: string): AreaFeatures[] {
  const q = normalized(query);
  const qKey = romanizedKey(query);
  const scored = areas
    .map((area) => ({ area, score: matchScore(area, q, qKey) }))
    .filter((match) => match.score !== MATCH_NONE);
  scored.sort((a, b) => b.score - a.score || a.area.locality_id.localeCompare(b.area.locality_id));
  return scored.slice(0, LOOKUP_LIMIT).map((match) => match.area);
}

function areasByAlias(ctx: ToolContext, query: string): FoundArea[] {
  const key = aliasKey(query);
  if (key === "") return [];
  const found = new Map<string, FoundArea>();
  for (const row of ctx.features.aliases ?? []) {
    const area =
      row.aliasKey === key && !found.has(row.localityId)
        ? areaById(ctx.features, row.localityId)
        : undefined;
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

/** The first station or place matching free text, as an anchor location. null: no match. Throws when the search fails. */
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
  return row.kind === "poi"
    ? {
        location: { point: { lat: row.lat, lon: row.lon } },
        resolved: { from, place_id: row.id, name },
      }
    : { location: { stationId: row.id }, resolved: { from, station_id: row.id, name } };
}

interface FoundArea {
  area: AreaFeatures;
  via?: Record<string, string>;
}

/** Localities around the station best matching `query`: empty when no station matches, null when the search itself failed. */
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
  const byName = searchAreas(ctx.features.areas, query);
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
      ...(via ? { matched_via: via } : {}),
      ...(transit ? { transit } : {}),
    };
  });
  return ok({ kind: "area", matches });
}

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
      // A station id goes in anchor.stationId; a place goes in anchor.point.
      ...(r.kind === "poi" ? { place_id: r.id } : { station_id: r.id }),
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
