import type { Pool } from "pg";

import { MARKET_FACTOR_MAX, MARKET_FACTOR_MIN } from "./import-rent-reference.js";
import { runIfMain } from "./lib/cli.js";
import { createPool } from "./lib/db.js";
import { RAIL_MODES } from "./stage-mlit/rail-mode.js";

interface Check {
  readonly label: string;
  readonly sql: string;
  readonly expect: (value: number) => boolean;
  readonly examplesSql?: string;
  readonly skipWhenEmpty?: { readonly sql: string; readonly reason: string };
  readonly warnOnly?: boolean;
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
const POI_CATEGORIES_SQL =
  "unnest(ARRAY['supermarket','convenience','restaurant','cafe','bar','health']) AS c(category)";

const EMPTY_SAFETY = {
  sql: "SELECT count(*)::int AS value FROM locality_safety",
  reason: "locality_safety is empty (run pnpm import:safety)",
};

const EMPTY_REFERENCE_SET = {
  sql: "SELECT count(*)::int AS value FROM commute_reference",
  reason: "commute_reference is empty (run pnpm import:commute-reference)",
};

function safetyMatchCheck(column: string): Check {
  return {
    label: `safety match rate: ${column} non-null (percent, min ${String(MIN_SAFETY_MATCH_PERCENT)})`,
    sql: `SELECT round(100.0 * count(s.${column}) / count(*), 1)::float AS value FROM localities l LEFT JOIN locality_safety s USING (locality_id)`,
    expect: (n) => n >= MIN_SAFETY_MATCH_PERCENT,
    skipWhenEmpty: EMPTY_SAFETY,
  };
}

const checks: readonly Check[] = [
  {
    label: "exactly 23 wards",
    sql: "SELECT count(*)::int AS value FROM wards",
    expect: (n) => n === 23,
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
    expect: (n) => n === 23,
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
    skipWhenEmpty: EMPTY_REFERENCE_SET,
  },
  {
    label: "commute error model rows",
    sql: "SELECT count(*)::int AS value FROM commute_error_model",
    expect: (n) => n > 0,
    skipWhenEmpty: EMPTY_REFERENCE_SET,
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
    warnOnly: true,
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
    skipWhenEmpty: {
      sql: "SELECT count(*)::int AS value FROM data_releases",
      reason: "no data release recorded (run pnpm derive)",
    },
  },
  {
    ...zeroCountCheck({
      label: `rent_stats.market_factor outside ${String(MARKET_FACTOR_MIN)}–${String(MARKET_FACTOR_MAX)} (the import:rent-reference clamp)`,
      table: "rent_stats",
      where: `market_factor NOT BETWEEN ${String(MARKET_FACTOR_MIN)} AND ${String(MARKET_FACTOR_MAX)}`,
    }),
    skipWhenEmpty: {
      sql: "SELECT count(*)::int AS value FROM rent_reference",
      reason: "rent_reference is empty (no market factor was fitted)",
    },
  },
];

async function describeFailure(pool: Pool, check: Check, value: number): Promise<string> {
  const message = `${check.label}: ${String(value)}`;
  if (check.examplesSql === undefined) return message;
  const { rows } = await pool.query<{ example: string }>(check.examplesSql);
  return `${message} (e.g. ${rows.map((r) => r.example).join(", ")})`;
}

export async function runDataValidation(): Promise<void> {
  const pool = createPool();
  try {
    const failures: string[] = [];
    for (const check of checks) {
      if (check.skipWhenEmpty) {
        const { rows } = await pool.query<{ value: number }>(check.skipWhenEmpty.sql);
        if (Number(rows[0]?.value ?? 0) === 0) {
          console.warn(`data:validate — skipped: ${check.label} (${check.skipWhenEmpty.reason})`);
          continue;
        }
      }
      const { rows } = await pool.query<{ value: number }>(check.sql);
      const value = Number(rows[0]?.value ?? NaN);
      if (!check.expect(value)) {
        const message = await describeFailure(pool, check, value);
        if (check.warnOnly) console.warn(`data:validate — warning: ${message}`);
        else failures.push(message);
      } else console.log(`data:validate — ok: ${check.label} (${String(value)})`);
    }
    if (failures.length > 0)
      throw new Error(`data validation failed:\n${failures.map((x) => `- ${x}`).join("\n")}`);
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  if (!process.env["DATABASE_URL"]) {
    console.error("DATABASE_URL is required for data:validate");
    process.exit(1);
  }
  await runDataValidation();
}

runIfMain(import.meta.url, main);
