import type { Pool } from "pg";

import { runIfMain } from "./lib/cli.js";
import { withPool } from "./lib/db.js";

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

const GOLDEN_REFERENCE_MAX_MAE_MINUTES = 4;

const CENSUS_2020_TOTAL_POPULATION = 9_733_276;
const CENSUS_TOLERANCE = 0.05;
const RELEASE_STALE_DAYS = 400;
const MIN_SAFETY_MATCH_PERCENT = 90;
const MIN_STATION_GROUPS = 450;
const MAX_STATION_GROUPS = 550;
const MIN_POIS_PER_CATEGORY = 100;
const MAX_TOP_POI_CATEGORY_PERCENT = 60;
const MIN_RENT_PER_SQM_YEN = 1500;
const MAX_RENT_PER_SQM_YEN = 8000;
const MAX_FAR_LAND_VALUE_PERCENT = 15;
const FAR_LAND_VALUE_M = 1000;
const MIN_LAST_TRAIN_MIN = 1200;
const MAX_LAST_TRAIN_MIN = 1700;
const MIN_LAST_TRAIN_COVERAGE_PERCENT = 20;
const MIN_MARKET_FACTOR = 0.8;
const MAX_MARKET_FACTOR = 2.5;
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
const EXAMPLE_COUNT = 5;
const POI_CATEGORIES_SQL =
  "unnest(ARRAY['supermarket','convenience','restaurant','cafe','bar','health']) AS c(category)";

function whenTableEmpty(table: string, advice?: string): SkipWhenEmpty {
  return {
    sql: `SELECT count(*)::int AS value FROM ${table}`,
    reason: advice ? `${table} is empty (${advice})` : `${table} is empty`,
  };
}

interface BadRows {
  readonly table: string;
  readonly where: string;
  readonly example: string;
  readonly orderBy?: string;
}

function badRows({ table, where, example, orderBy }: BadRows): Pick<Check, "sql" | "examplesSql"> {
  const order = orderBy ? ` ORDER BY ${orderBy}` : "";
  return {
    sql: `SELECT count(*)::int AS value FROM ${table} WHERE ${where}`,
    examplesSql: `SELECT ${example} AS example FROM ${table} WHERE ${where}${order} LIMIT ${String(EXAMPLE_COUNT)}`,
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
  {
    label: "valid ward geometry",
    sql: "SELECT count(*)::int AS value FROM wards WHERE NOT ST_IsValid(geom)",
    expect: (n) => n === 0,
  },
  {
    label: `station coverage (${String(MIN_STATION_GROUPS)}–${String(MAX_STATION_GROUPS)})`,
    sql: "SELECT count(*)::int AS value FROM station_groups",
    expect: (n) => n >= MIN_STATION_GROUPS && n <= MAX_STATION_GROUPS,
  },
  {
    label: "stations missing wards",
    sql: "SELECT count(*)::int AS value FROM station_groups WHERE ward_code IS NULL",
    expect: (n) => n === 0,
  },
  {
    label: "unclassified rail lines",
    sql: "SELECT count(*)::int AS value FROM rail_lines WHERE mode NOT IN ('subway','local_rail','commuter_rail','monorail')",
    expect: (n) => n === 0,
  },
  {
    label: "orphan topology stations",
    sql: "SELECT count(*)::int AS value FROM station_groups s WHERE NOT EXISTS (SELECT 1 FROM rail_edges e WHERE e.from_station_group_id=s.station_group_id OR e.to_station_group_id=s.station_group_id)",
    expect: (n) => n === 0,
  },
  {
    label: "2023 e-Stat rows",
    sql: "SELECT count(*)::int AS value FROM rent_stats WHERE source='estat' AND period='2023'",
    expect: (n) => n === WARDS,
  },
  {
    label: "seed/fixture rows",
    sql: "SELECT count(*)::int AS value FROM (SELECT source FROM wards UNION ALL SELECT source FROM station_groups UNION ALL SELECT source FROM rail_lines UNION ALL SELECT source FROM land_prices UNION ALL SELECT source FROM zoning_areas) x WHERE source IN ('seed','fixture')",
    expect: (n) => n === 0,
  },
  {
    label: "residential L01 points",
    sql: "SELECT count(*)::int AS value FROM land_prices WHERE source='mlit' AND use_category='residential'",
    expect: (n) => n > 0,
  },
  {
    label: "valid A55 geometry",
    sql: "SELECT count(*)::int AS value FROM zoning_areas WHERE source='mlit' AND NOT ST_IsValid(geom)",
    expect: (n) => n === 0,
  },
  {
    label: "complete normalized metrics",
    sql: "SELECT count(*)::int AS value FROM neighborhood_metrics WHERE norm_amenity_supermarket NOT BETWEEN 0 AND 100 OR norm_amenity_restaurant NOT BETWEEN 0 AND 100 OR norm_quietness NOT BETWEEN 0 AND 100",
    expect: (n) => n === 0,
  },
  {
    label: "valid locality geometry",
    sql: "SELECT count(*)::int AS value FROM localities WHERE NOT ST_IsValid(geom) OR NOT ST_Covers(geom, centroid)",
    expect: (n) => n === 0,
  },
  {
    label: "locality boundary coverage",
    sql: "SELECT count(*)::int AS value FROM localities",
    expect: (n) => n > 0,
  },
  {
    label: "nine contained samples per locality",
    sql: "SELECT count(*)::int AS value FROM localities l WHERE (SELECT count(*) FROM locality_samples s WHERE s.locality_id=l.locality_id) <> 9 OR EXISTS (SELECT 1 FROM locality_samples s WHERE s.locality_id=l.locality_id AND NOT ST_Covers(l.geom, s.point))",
    expect: (n) => n === 0,
  },
  {
    label: "complete locality metrics",
    sql: "SELECT count(*)::int AS value FROM locality_metrics WHERE norm_amenity_supermarket NOT BETWEEN 0 AND 100 OR norm_amenity_restaurant NOT BETWEEN 0 AND 100 OR norm_quietness NOT BETWEEN 0 AND 100",
    expect: (n) => n === 0,
  },
  {
    label: "romanized locality names",
    sql: "SELECT count(*)::int AS value FROM localities WHERE name_en IS NULL OR btrim(name_en) = '' OR name_en = name_ja",
    expect: (n) => n === 0,
  },
  {
    label: "romanized station names (name_en with no Latin letters)",
    ...badRows({
      table: "station_groups",
      where: "name_en !~ '[A-Za-z]'",
      example: "name_ja",
      orderBy: "name_ja",
    }),
    expect: (n) => n === 0,
  },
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
  {
    label: "Shinkansen ride edges",
    sql: "SELECT count(*)::int AS value FROM rail_edges e JOIN rail_lines l USING (rail_line_id) WHERE e.edge_type = 'ride' AND l.name_ja LIKE '%新幹線%'",
    expect: (n) => n === 0,
  },
  {
    label: `golden reference MAE (minutes, max ${String(GOLDEN_REFERENCE_MAX_MAE_MINUTES)})`,
    sql: "SELECT COALESCE(avg(abs(model_minutes - reference_minutes)), 1e9) AS value FROM commute_reference WHERE model_minutes IS NOT NULL",
    expect: (n) => n <= GOLDEN_REFERENCE_MAX_MAE_MINUTES,
    skipWhenEmpty: emptyReferenceSet,
  },
  {
    label: "commute error model rows",
    sql: "SELECT count(*)::int AS value FROM commute_error_model",
    expect: (n) => n > 0,
    skipWhenEmpty: emptyReferenceSet,
  },
  {
    label: "localities with missing or impossible population",
    ...badRows({
      table: "localities",
      where: "population IS NULL OR population < 0 OR (population = 0 AND households > 0)",
      example: "name_ja",
      orderBy: "name_ja",
    }),
    expect: (n) => n === 0,
  },
  {
    label: `23-ward population within ${String(CENSUS_TOLERANCE * 100)}% of the 2020 census (${String(CENSUS_2020_TOTAL_POPULATION)})`,
    sql: `SELECT COALESCE(abs(sum(population) - ${String(CENSUS_2020_TOTAL_POPULATION)}) / ${String(CENSUS_2020_TOTAL_POPULATION)}.0, 1) AS value FROM localities`,
    expect: (n) => n <= CENSUS_TOLERANCE,
  },
  {
    label: `locality rent_per_sqm_yen outside ${String(MIN_RENT_PER_SQM_YEN)}–${String(MAX_RENT_PER_SQM_YEN)}`,
    ...badRows({
      table: "locality_metrics",
      where: `rent_per_sqm_yen IS NOT NULL AND rent_per_sqm_yen NOT BETWEEN ${String(MIN_RENT_PER_SQM_YEN)} AND ${String(MAX_RENT_PER_SQM_YEN)}`,
      example: "locality_id || '=' || round(rent_per_sqm_yen)::text",
      orderBy: "rent_per_sqm_yen",
    }),
    expect: (n) => n === 0,
  },
  {
    label: `localities with nearest land-value point over 1 km (percent, max ${String(MAX_FAR_LAND_VALUE_PERCENT)})`,
    sql: `SELECT COALESCE(round(100.0 * count(*) FILTER (WHERE land_value_nearest_m > ${String(FAR_LAND_VALUE_M)}) / NULLIF(count(*), 0), 1), 100)::float AS value FROM locality_metrics`,
    expect: (n) => n <= MAX_FAR_LAND_VALUE_PERCENT,
    warnOnly: "the nearest point comes from L01 alone until the prefectural L02 survey is imported",
  },
  safetyMatchCheck("quake_rank"),
  safetyMatchCheck("flood_share"),
  safetyMatchCheck("crime_per_1k"),
  {
    label: `POI categories with fewer than ${String(MIN_POIS_PER_CATEGORY)} rows (supermarket, convenience, restaurant, cafe, bar, health)`,
    sql: `SELECT count(*)::int AS value FROM ${POI_CATEGORIES_SQL} WHERE (SELECT count(*) FROM pois p WHERE p.category = c.category) < ${String(MIN_POIS_PER_CATEGORY)}`,
    expect: (n) => n === 0,
    examplesSql: `SELECT c.category AS example FROM ${POI_CATEGORIES_SQL} WHERE (SELECT count(*) FROM pois p WHERE p.category = c.category) < ${String(MIN_POIS_PER_CATEGORY)}`,
  },
  {
    label: `largest POI category share (percent, max ${String(MAX_TOP_POI_CATEGORY_PERCENT)})`,
    sql: "SELECT COALESCE(round(100.0 * max(n) / NULLIF(sum(n), 0), 1), 100)::float AS value FROM (SELECT count(*) AS n FROM pois GROUP BY category) c",
    expect: (n) => n <= MAX_TOP_POI_CATEGORY_PERCENT,
  },
  {
    label: "duplicate locality_id",
    sql: "SELECT count(*)::int AS value FROM (SELECT locality_id FROM localities GROUP BY locality_id HAVING count(*) > 1) d",
    expect: (n) => n === 0,
  },
  {
    label: "line_crowding rows without a rail line",
    sql: "SELECT count(*)::int AS value FROM line_crowding WHERE rail_line_id IS NULL",
    expect: (n) => n === 0,
    warnOnly:
      "an MLIT line that is not in the routing graph is stored without a line and shows nowhere",
    skipWhenEmpty: whenTableEmpty("line_crowding", "run pnpm import:line-crowding"),
  },
  {
    label: "station_last_train last departures before 20:00 or after 04:20 (a parse slip)",
    ...badRows({
      table: "station_last_train",
      where: `last_departure_min NOT BETWEEN ${String(MIN_LAST_TRAIN_MIN)} AND ${String(MAX_LAST_TRAIN_MIN)}`,
      example: "station_group_id || ' ' || line_ja || ' ' || last_departure",
    }),
    expect: (n) => n === 0,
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
      "coverage is Toei and JR East by design: Metro and the private railways are not public",
    skipWhenEmpty: whenTableEmpty("station_last_train"),
  },
  {
    label: "localities without a locality_metrics row",
    sql: "SELECT count(*)::int AS value FROM localities l WHERE NOT EXISTS (SELECT 1 FROM locality_metrics m WHERE m.locality_id = l.locality_id)",
    expect: (n) => n === 0,
  },
  {
    label: `data release age (days, max ${String(RELEASE_STALE_DAYS)})`,
    sql: "SELECT floor(extract(epoch FROM now() - max(created_at)) / 86400)::int AS value FROM data_releases",
    expect: (n) => n <= RELEASE_STALE_DAYS,
    skipWhenEmpty: whenTableEmpty("data_releases", "run pnpm derive"),
  },
  {
    label: `rent_stats.market_factor outside ${String(MIN_MARKET_FACTOR)}–${String(MAX_MARKET_FACTOR)} (the import:rent-reference clamp)`,
    sql: `SELECT count(*)::int AS value FROM rent_stats WHERE market_factor NOT BETWEEN ${String(MIN_MARKET_FACTOR)} AND ${String(MAX_MARKET_FACTOR)}`,
    expect: (n) => n === 0,
    skipWhenEmpty: whenTableEmpty("rent_reference", "no market factor was fitted"),
  },
  {
    label: `localities with a terrain row, percent (min ${String(MIN_TERRAIN_COVERAGE_PERCENT)})`,
    sql: "SELECT round(100.0 * count(t.locality_id) / NULLIF(count(*), 0), 1)::float AS value FROM localities l LEFT JOIN locality_terrain t USING (locality_id)",
    expect: (n) => n >= MIN_TERRAIN_COVERAGE_PERCENT,
    skipWhenEmpty: whenTableEmpty("locality_terrain", "run pnpm fetch:dem and pnpm import:terrain"),
  },
  {
    label: `locality median slope above ${String(MAX_MEDIAN_SLOPE_PERCENT)} percent, or median elevation outside ${String(MIN_MEDIAN_ELEVATION_M)} to ${String(MAX_MEDIAN_ELEVATION_M)} m`,
    ...badRows({
      table: "locality_terrain",
      where: `slope_median_pct > ${String(MAX_MEDIAN_SLOPE_PERCENT)} OR elevation_median_m NOT BETWEEN ${String(MIN_MEDIAN_ELEVATION_M)} AND ${String(MAX_MEDIAN_ELEVATION_M)}`,
      example: "locality_id || '=' || round(slope_median_pct::numeric, 1)::text",
    }),
    expect: (n) => n === 0,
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
    label: `land-price change outside ${String(MIN_LAND_CHANGE_PERCENT)} to +${String(MAX_LAND_CHANGE_PERCENT)} percent`,
    ...badRows({
      table: "locality_land_trend",
      where: LAND_CHANGE_COLUMNS.map(
        (c) =>
          `${c} NOT BETWEEN ${String(MIN_LAND_CHANGE_PERCENT)} AND ${String(MAX_LAND_CHANGE_PERCENT)}`,
      ).join(" OR "),
      example: "locality_id || '=' || round(change_5y_pct::numeric, 1)::text",
    }),
    expect: (n) => n === 0,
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

runIfMain(import.meta.url, runDataValidation);
