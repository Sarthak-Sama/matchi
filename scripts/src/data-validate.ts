import type { Pool } from "pg";

import { MARKET_FACTOR_MAX, MARKET_FACTOR_MIN } from "./import-rent-reference.js";
import { runIfMain } from "./lib/cli.js";
import { withPool } from "./lib/db.js";
import { RAIL_MODES } from "./stage-mlit/rail-mode.js";

interface SkipWhenEmpty {
  readonly sql: string;
  readonly reason: string;
}

interface Check {
  readonly label: string;
  readonly sql: string;
  readonly expect: (value: number) => boolean;
  readonly examplesSql?: string;
  readonly skipWhenEmpty?: SkipWhenEmpty;
  readonly warnOnly?: string;
}

interface ZeroCountSpec {
  readonly label: string;
  readonly table: string;
  readonly where: string;
  readonly examples?: { readonly select: string; readonly orderBy?: string };
}

const EXAMPLE_LIMIT = 5;

export function zeroCountCheck(spec: ZeroCountSpec): Check {
  const { label, table, where, examples } = spec;
  let examplesSql: string | undefined;
  if (examples !== undefined) {
    examplesSql = `SELECT ${examples.select} AS example FROM ${table} WHERE ${where}`;
    if (examples.orderBy !== undefined) {
      examplesSql += ` ORDER BY ${examples.orderBy} LIMIT ${String(EXAMPLE_LIMIT)}`;
    }
  }
  return {
    label,
    sql: `SELECT count(*)::int AS value FROM ${table} WHERE ${where}`,
    expect: (n) => n === 0,
    examplesSql,
  };
}

const GOLDEN_REFERENCE_MAX_MAE_MINUTES = 4;

// 2020 census, resident population of the 23 special wards (Statistics Bureau of Japan).
const CENSUS_2020_TOTAL_POPULATION = 9_733_276;
const CENSUS_TOLERANCE = 0.05;
// Same horizon as DATA_STALE_DAYS in api/src/routes/lib/data-vintages.ts.
const RELEASE_STALE_DAYS = 400;
const MIN_SAFETY_MATCH_PERCENT = 90;
const NOT_COMPARED_MAE_MINUTES = 1e9;
const RAIL_MODE_LIST_SQL = RAIL_MODES.map((mode) => `'${mode}'`).join(",");
const OUT_OF_RANGE_NORMALIZED_SCORE =
  "norm_amenity_supermarket NOT BETWEEN 0 AND 100 OR norm_amenity_restaurant NOT BETWEEN 0 AND 100 OR norm_quietness NOT BETWEEN 0 AND 100";
const MIN_LAST_TRAIN_MIN = 1200;
const MAX_LAST_TRAIN_MIN = 1700;
const MIN_LAST_TRAIN_COVERAGE_PERCENT = 20;
const MIN_TERRAIN_COVERAGE_PERCENT = 95;
const MAX_MEDIAN_SLOPE_PERCENT = 30;
const MIN_MEDIAN_ELEVATION_M = -10;
const MAX_MEDIAN_ELEVATION_M = 120;
const MIN_LAND_TREND_COVERAGE_PERCENT = 80;
const MIN_LAND_CHANGE_PERCENT = -60;
const MAX_LAND_CHANGE_PERCENT = 200;
const LAND_CHANGE_COLUMNS = ["change_1y_pct", "change_5y_pct", "change_10y_pct"];
const MIN_BUILDING_YEAR = 1960;
const MAX_BUILDING_YEAR = 2023;
const WARDS = 23;
const POI_CATEGORIES_SQL =
  "unnest(ARRAY['supermarket','convenience','restaurant','cafe','bar','health']) AS c(category)";

function whenTableEmpty(table: string, advice?: string): SkipWhenEmpty {
  return {
    sql: `SELECT count(*)::int AS value FROM ${table}`,
    reason: advice ? `${table} is empty (${advice})` : `${table} is empty`,
  };
}

const emptySafety = whenTableEmpty("locality_safety", "run pnpm import:safety");
const emptyReferenceSet = whenTableEmpty("commute_reference", "run pnpm import:commute-reference");
const emptyTerrain = whenTableEmpty("locality_terrain");
const emptyLandTrend = whenTableEmpty("locality_land_trend", "run pnpm import:land-trend");

function safetyMatchCheck(column: string): Check {
  return {
    label: `safety match rate: ${column} non-null (percent, min ${String(MIN_SAFETY_MATCH_PERCENT)})`,
    sql: `SELECT round(100.0 * count(s.${column}) / count(*), 1)::float AS value FROM localities l LEFT JOIN locality_safety s USING (locality_id)`,
    expect: (n) => n >= MIN_SAFETY_MATCH_PERCENT,
    skipWhenEmpty: emptySafety,
  };
}

const checks: readonly Check[] = [
  {
    label: `exactly ${String(WARDS)} wards`,
    sql: "SELECT count(*)::int AS value FROM wards",
    expect: (n) => n === WARDS,
  },
  zeroCountCheck({
    label: "valid ward geometry",
    table: "wards",
    where: "NOT ST_IsValid(geom)",
  }),
  {
    label: "station coverage (450–550)",
    sql: "SELECT count(*)::int AS value FROM station_groups",
    expect: (n) => n >= 450 && n <= 550,
  },
  zeroCountCheck({
    label: "stations missing wards",
    table: "station_groups",
    where: "ward_code IS NULL",
  }),
  zeroCountCheck({
    label: "unclassified rail lines",
    table: "rail_lines",
    where: `mode NOT IN (${RAIL_MODE_LIST_SQL})`,
  }),
  zeroCountCheck({
    label: "orphan topology stations",
    table: "station_groups s",
    where:
      "NOT EXISTS (SELECT 1 FROM rail_edges e WHERE e.from_station_group_id=s.station_group_id OR e.to_station_group_id=s.station_group_id)",
  }),
  {
    label: "2023 e-Stat rows",
    sql: "SELECT count(*)::int AS value FROM rent_stats WHERE source='estat' AND period='2023'",
    expect: (n) => n === WARDS,
  },
  zeroCountCheck({
    label: "seed/fixture rows",
    table:
      "(SELECT source FROM wards UNION ALL SELECT source FROM station_groups UNION ALL SELECT source FROM rail_lines UNION ALL SELECT source FROM land_prices UNION ALL SELECT source FROM zoning_areas) x",
    where: "source IN ('seed','fixture')",
  }),
  {
    label: "residential L01 points",
    sql: "SELECT count(*)::int AS value FROM land_prices WHERE source='mlit' AND use_category='residential'",
    expect: (n) => n > 0,
  },
  zeroCountCheck({
    label: "valid A55 geometry",
    table: "zoning_areas",
    where: "source='mlit' AND NOT ST_IsValid(geom)",
  }),
  zeroCountCheck({
    label: "complete normalized metrics",
    table: "neighborhood_metrics",
    where: OUT_OF_RANGE_NORMALIZED_SCORE,
  }),
  zeroCountCheck({
    label: "valid locality geometry",
    table: "localities",
    where: "NOT ST_IsValid(geom) OR NOT ST_Covers(geom, centroid)",
  }),
  {
    label: "locality boundary coverage",
    sql: "SELECT count(*)::int AS value FROM localities",
    expect: (n) => n > 0,
  },
  zeroCountCheck({
    label: "nine contained samples per locality",
    table: "localities l",
    where:
      "(SELECT count(*) FROM locality_samples s WHERE s.locality_id=l.locality_id) <> 9 OR EXISTS (SELECT 1 FROM locality_samples s WHERE s.locality_id=l.locality_id AND NOT ST_Covers(l.geom, s.point))",
  }),
  zeroCountCheck({
    label: "complete locality metrics",
    table: "locality_metrics",
    where: OUT_OF_RANGE_NORMALIZED_SCORE,
  }),
  zeroCountCheck({
    label: "romanized locality names",
    table: "localities",
    where: "name_en IS NULL OR btrim(name_en) = '' OR name_en = name_ja",
  }),
  zeroCountCheck({
    label: "romanized station names (name_en with no Latin letters)",
    table: "station_groups",
    where: "name_en !~ '[A-Za-z]'",
    examples: { select: "name_ja", orderBy: "name_ja" },
  }),
  {
    label: "Yamanote line is a closed ring (stations not at degree 2)",
    sql: `WITH members AS (
            SELECT e.from_station_group_id AS station, count(DISTINCT e.to_station_group_id) AS degree
            FROM rail_edges e JOIN rail_lines l USING (rail_line_id)
            WHERE e.edge_type = 'ride' AND l.name_ja = '山手線'
            GROUP BY e.from_station_group_id
          )
          SELECT (count(*) FILTER (WHERE degree <> 2) + CASE WHEN count(*) = 0 THEN 1 ELSE 0 END)::int AS value
          FROM members`,
    expect: (n) => n === 0,
  },
  zeroCountCheck({
    label: "Shinkansen ride edges",
    table: "rail_edges e JOIN rail_lines l USING (rail_line_id)",
    where: "e.edge_type = 'ride' AND l.name_ja LIKE '%新幹線%'",
  }),
  {
    label: `golden reference MAE (minutes, max ${String(GOLDEN_REFERENCE_MAX_MAE_MINUTES)})`,
    sql: `SELECT COALESCE(avg(abs(model_minutes - reference_minutes)), ${NOT_COMPARED_MAE_MINUTES}) AS value FROM commute_reference WHERE model_minutes IS NOT NULL`,
    expect: (n) => n <= GOLDEN_REFERENCE_MAX_MAE_MINUTES,
    skipWhenEmpty: emptyReferenceSet,
  },
  {
    label: "commute error model rows",
    sql: "SELECT count(*)::int AS value FROM commute_error_model",
    expect: (n) => n > 0,
    skipWhenEmpty: emptyReferenceSet,
  },
  zeroCountCheck({
    label: "localities with missing or impossible population",
    table: "localities",
    where: "population IS NULL OR population < 0 OR (population = 0 AND households > 0)",
    examples: { select: "name_ja", orderBy: "name_ja" },
  }),
  {
    label: `23-ward population within ${String(CENSUS_TOLERANCE * 100)}% of the 2020 census (${String(CENSUS_2020_TOTAL_POPULATION)})`,
    sql: `SELECT COALESCE(abs(sum(population) - ${String(CENSUS_2020_TOTAL_POPULATION)}) / ${String(CENSUS_2020_TOTAL_POPULATION)}.0, 1) AS value FROM localities`,
    expect: (n) => n <= CENSUS_TOLERANCE,
  },
  zeroCountCheck({
    label: "locality rent_per_sqm_yen outside 1,500–8,000",
    table: "locality_metrics",
    where: "rent_per_sqm_yen IS NOT NULL AND rent_per_sqm_yen NOT BETWEEN 1500 AND 8000",
    examples: {
      select: "locality_id || '=' || round(rent_per_sqm_yen)::text",
      orderBy: "rent_per_sqm_yen",
    },
  }),
  {
    label: "localities with nearest land-value point over 1 km (percent, max 15)",
    sql: "SELECT COALESCE(round(100.0 * count(*) FILTER (WHERE land_value_nearest_m > 1000) / NULLIF(count(*), 0), 1), 100)::float AS value FROM locality_metrics",
    expect: (n) => n <= 15,
    warnOnly: "the nearest point comes from L01 alone until the prefectural L02 survey is imported",
  },
  safetyMatchCheck("quake_rank"),
  safetyMatchCheck("flood_share"),
  safetyMatchCheck("crime_per_1k"),
  zeroCountCheck({
    label:
      "POI categories with fewer than 100 rows (supermarket, convenience, restaurant, cafe, bar, health)",
    table: POI_CATEGORIES_SQL,
    where: "(SELECT count(*) FROM pois p WHERE p.category = c.category) < 100",
    examples: { select: "c.category" },
  }),
  {
    label: "largest POI category share (percent, max 60)",
    sql: "SELECT COALESCE(round(100.0 * max(n) / NULLIF(sum(n), 0), 1), 100)::float AS value FROM (SELECT count(*) AS n FROM pois GROUP BY category) c",
    expect: (n) => n <= 60,
  },
  {
    label: "duplicate locality_id",
    sql: "SELECT count(*)::int AS value FROM (SELECT locality_id FROM localities GROUP BY locality_id HAVING count(*) > 1) d",
    expect: (n) => n === 0,
  },
  zeroCountCheck({
    label: "localities without a locality_metrics row",
    table: "localities l",
    where: "NOT EXISTS (SELECT 1 FROM locality_metrics m WHERE m.locality_id = l.locality_id)",
  }),
  {
    label: `data release age (days, max ${String(RELEASE_STALE_DAYS)})`,
    sql: "SELECT floor(extract(epoch FROM now() - max(created_at)) / 86400)::int AS value FROM data_releases",
    expect: (n) => n <= RELEASE_STALE_DAYS,
    skipWhenEmpty: whenTableEmpty("data_releases", "run pnpm derive"),
  },
  {
    ...zeroCountCheck({
      label: `rent_stats.market_factor outside ${String(MARKET_FACTOR_MIN)}–${String(MARKET_FACTOR_MAX)} (the import:rent-reference clamp)`,
      table: "rent_stats",
      where: `market_factor NOT BETWEEN ${String(MARKET_FACTOR_MIN)} AND ${String(MARKET_FACTOR_MAX)}`,
    }),
    skipWhenEmpty: whenTableEmpty("rent_reference", "no market factor was fitted"),
  },
  {
    ...zeroCountCheck({
      label: "line_crowding rows without a rail line",
      table: "line_crowding",
      where: "rail_line_id IS NULL",
    }),
    warnOnly:
      "an MLIT line that is not in the routing graph is stored without a line and shows nowhere",
    skipWhenEmpty: whenTableEmpty("line_crowding", "run pnpm import:line-crowding"),
  },
  {
    ...zeroCountCheck({
      label: "station_last_train last departures before 20:00 or after 04:20 (a parse slip)",
      table: "station_last_train",
      where: `last_departure_min NOT BETWEEN ${String(MIN_LAST_TRAIN_MIN)} AND ${String(MAX_LAST_TRAIN_MIN)}`,
      examples: {
        select: "station_group_id || ' ' || line_ja || ' ' || last_departure",
        orderBy: "station_group_id",
      },
    }),
    skipWhenEmpty: whenTableEmpty(
      "station_last_train",
      "run pnpm fetch:last-train and pnpm import:last-train",
    ),
  },
  {
    label: `station groups with a last train, percent (min ${String(MIN_LAST_TRAIN_COVERAGE_PERCENT)})`,
    sql: "SELECT round(100.0 * count(DISTINCT t.station_group_id) / NULLIF((SELECT count(*) FROM station_groups), 0), 1)::float AS value FROM station_last_train t",
    expect: (n) => n >= MIN_LAST_TRAIN_COVERAGE_PERCENT,
    warnOnly:
      "coverage is ODPT timetables (Tokyo Metro, Toei, Rinkai, Tsukuba Express, Yurikamome) plus JR East and private railways from their published timetables; lines without a public timetable stay empty",
    skipWhenEmpty: whenTableEmpty("station_last_train"),
  },
  {
    label: `localities with a terrain row, percent (min ${String(MIN_TERRAIN_COVERAGE_PERCENT)})`,
    sql: "SELECT round(100.0 * count(t.locality_id) / NULLIF(count(*), 0), 1)::float AS value FROM localities l LEFT JOIN locality_terrain t USING (locality_id)",
    expect: (n) => n >= MIN_TERRAIN_COVERAGE_PERCENT,
    skipWhenEmpty: whenTableEmpty("locality_terrain", "run pnpm fetch:dem and pnpm import:terrain"),
  },
  {
    ...zeroCountCheck({
      label: `locality median slope above ${String(MAX_MEDIAN_SLOPE_PERCENT)} percent, or median elevation outside ${String(MIN_MEDIAN_ELEVATION_M)} to ${String(MAX_MEDIAN_ELEVATION_M)} m`,
      table: "locality_terrain",
      where: `slope_median_pct > ${String(MAX_MEDIAN_SLOPE_PERCENT)} OR elevation_median_m NOT BETWEEN ${String(MIN_MEDIAN_ELEVATION_M)} AND ${String(MAX_MEDIAN_ELEVATION_M)}`,
      examples: {
        select: "locality_id || '=' || round(slope_median_pct::numeric, 1)::text",
        orderBy: "locality_id",
      },
    }),
    skipWhenEmpty: emptyTerrain,
  },
  {
    label: `localities with a land-price trend, percent (min ${String(MIN_LAND_TREND_COVERAGE_PERCENT)})`,
    sql: "SELECT round(100.0 * count(t.locality_id) / NULLIF(count(*), 0), 1)::float AS value FROM localities l LEFT JOIN locality_land_trend t USING (locality_id)",
    expect: (n) => n >= MIN_LAND_TREND_COVERAGE_PERCENT,
    warnOnly: "areas without a nearby survey point show no land-price line",
    skipWhenEmpty: emptyLandTrend,
  },
  {
    ...zeroCountCheck({
      label: `land-price change outside ${String(MIN_LAND_CHANGE_PERCENT)} to +${String(MAX_LAND_CHANGE_PERCENT)} percent`,
      table: "locality_land_trend",
      where: LAND_CHANGE_COLUMNS.map(
        (c) =>
          `${c} NOT BETWEEN ${String(MIN_LAND_CHANGE_PERCENT)} AND ${String(MAX_LAND_CHANGE_PERCENT)}`,
      ).join(" OR "),
      examples: {
        select: "locality_id || '=' || round(change_5y_pct::numeric, 1)::text",
        orderBy: "locality_id",
      },
    }),
    skipWhenEmpty: emptyLandTrend,
  },
  {
    label: `wards with building age (want ${String(WARDS)})`,
    sql: `SELECT count(*)::int AS value FROM ward_building_age WHERE median_year_built BETWEEN ${String(MIN_BUILDING_YEAR)} AND ${String(MAX_BUILDING_YEAR)}`,
    expect: (n) => n === WARDS,
    skipWhenEmpty: whenTableEmpty("ward_building_age", "run pnpm import:building-age"),
  },
];

async function describeFailure(pool: Pool, check: Check, value: number): Promise<string> {
  const message = `${check.label}: ${String(value)}`;
  if (check.examplesSql === undefined) return message;
  const { rows } = await pool.query<{ example: string }>(check.examplesSql);
  return `${message} (e.g. ${rows.map((r) => r.example).join(", ")})`;
}

async function isSkipped(pool: Pool, check: Check): Promise<boolean> {
  if (!check.skipWhenEmpty) return false;
  const { rows } = await pool.query<{ value: number }>(check.skipWhenEmpty.sql);
  if (Number(rows[0]?.value ?? 0) !== 0) return false;
  console.warn(`data:validate — skipped: ${check.label} (${check.skipWhenEmpty.reason})`);
  return true;
}

export async function runDataValidation(): Promise<void> {
  await withPool(async (pool) => {
    const failures: string[] = [];
    for (const check of checks) {
      if (await isSkipped(pool, check)) continue;
      const { rows } = await pool.query<{ value: number }>(check.sql);
      const value = Number(rows[0]?.value ?? NaN);
      if (check.expect(value)) {
        console.log(`data:validate — ok: ${check.label} (${String(value)})`);
        continue;
      }
      const message = await describeFailure(pool, check, value);
      if (check.warnOnly) {
        console.warn(`data:validate — warning: ${message} (${check.warnOnly})`);
      } else {
        failures.push(message);
      }
    }
    if (failures.length > 0) {
      throw new Error(`data validation failed:\n${failures.map((x) => `- ${x}`).join("\n")}`);
    }
  });
}

async function main(): Promise<void> {
  if (!process.env["DATABASE_URL"]) {
    console.error("DATABASE_URL is required for data:validate");
    process.exit(1);
  }
  await runDataValidation();
}

runIfMain(import.meta.url, main);
