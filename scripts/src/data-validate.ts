import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

import { createPool } from "./lib/db.js";

interface Check {
  readonly label: string;
  readonly sql: string;
  readonly expect: (value: number) => boolean;
  // Warn and skip, rather than fail, while the count of this query is zero.
  // Appended to the failure message, so a failing count shows what to look at.
  readonly examplesSql?: string;
  readonly skipWhenEmpty?: { readonly sql: string; readonly reason: string };
  // Report a failing value as a warning, not a failure.
  readonly warnOnly?: boolean;
}

const GOLDEN_REFERENCE_MAX_MAE_MINUTES = 4;

// 2020 census, resident population of the 23 special wards (Statistics Bureau of Japan).
const CENSUS_2020_TOTAL_POPULATION = 9_733_276;
const CENSUS_TOLERANCE = 0.05;
// Same horizon as DATA_STALE_DAYS in api/src/routes/lib/data-vintages.ts.
const RELEASE_STALE_DAYS = 400;
const MIN_SAFETY_MATCH_PERCENT = 90;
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
  {
    label: "valid ward geometry",
    sql: "SELECT count(*)::int AS value FROM wards WHERE NOT ST_IsValid(geom)",
    expect: (n) => n === 0,
  },
  {
    label: "station coverage (450–550)",
    sql: "SELECT count(*)::int AS value FROM station_groups",
    expect: (n) => n >= 450 && n <= 550,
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
    expect: (n) => n === 23,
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
    sql: "SELECT count(*)::int AS value FROM station_groups WHERE name_en !~ '[A-Za-z]'",
    expect: (n) => n === 0,
    examplesSql:
      "SELECT name_ja AS example FROM station_groups WHERE name_en !~ '[A-Za-z]' ORDER BY name_ja LIMIT 5",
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
    // 1e9 when journeys are loaded but not compared yet, so it fails loudly.
    sql: "SELECT COALESCE(avg(abs(model_minutes - reference_minutes)), 1e9) AS value FROM commute_reference WHERE model_minutes IS NOT NULL",
    expect: (n) => n <= GOLDEN_REFERENCE_MAX_MAE_MINUTES,
    skipWhenEmpty: EMPTY_REFERENCE_SET,
  },
  {
    label: "commute error model rows",
    sql: "SELECT count(*)::int AS value FROM commute_error_model",
    expect: (n) => n > 0,
    skipWhenEmpty: EMPTY_REFERENCE_SET,
  },
  {
    label: "localities with missing or impossible population",
    sql: "SELECT count(*)::int AS value FROM localities WHERE population IS NULL OR population < 0 OR (population = 0 AND households > 0)",
    expect: (n) => n === 0,
    examplesSql:
      "SELECT name_ja AS example FROM localities WHERE population IS NULL OR population < 0 OR (population = 0 AND households > 0) ORDER BY name_ja LIMIT 5",
  },
  {
    label: `23-ward population within ${String(CENSUS_TOLERANCE * 100)}% of the 2020 census (${String(CENSUS_2020_TOTAL_POPULATION)})`,
    sql: `SELECT COALESCE(abs(sum(population) - ${String(CENSUS_2020_TOTAL_POPULATION)}) / ${String(CENSUS_2020_TOTAL_POPULATION)}.0, 1) AS value FROM localities`,
    expect: (n) => n <= CENSUS_TOLERANCE,
  },
  {
    label: "locality rent_per_sqm_yen outside 1,500–8,000",
    sql: "SELECT count(*)::int AS value FROM locality_metrics WHERE rent_per_sqm_yen IS NOT NULL AND rent_per_sqm_yen NOT BETWEEN 1500 AND 8000",
    expect: (n) => n === 0,
    examplesSql:
      "SELECT locality_id || '=' || round(rent_per_sqm_yen)::text AS example FROM locality_metrics WHERE rent_per_sqm_yen NOT BETWEEN 1500 AND 8000 ORDER BY rent_per_sqm_yen LIMIT 5",
  },
  {
    // Warn only: the nearest point comes from L01 alone until the prefectural L02 survey is imported.
    label: "localities with nearest land-value point over 1 km (percent, max 15)",
    sql: "SELECT COALESCE(round(100.0 * count(*) FILTER (WHERE land_value_nearest_m > 1000) / NULLIF(count(*), 0), 1), 100)::float AS value FROM locality_metrics",
    expect: (n) => n <= 15,
    warnOnly: true,
  },
  safetyMatchCheck("quake_rank"),
  safetyMatchCheck("flood_share"),
  safetyMatchCheck("crime_per_1k"),
  {
    label:
      "POI categories with fewer than 100 rows (supermarket, convenience, restaurant, cafe, bar, health)",
    sql: `SELECT count(*)::int AS value FROM ${POI_CATEGORIES_SQL} WHERE (SELECT count(*) FROM pois p WHERE p.category = c.category) < 100`,
    expect: (n) => n === 0,
    examplesSql: `SELECT c.category AS example FROM ${POI_CATEGORIES_SQL} WHERE (SELECT count(*) FROM pois p WHERE p.category = c.category) < 100`,
  },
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
  {
    // Warn only: a MLIT line that is not in the routing graph is stored without a line and shows nowhere.
    label: "line_crowding rows without a rail line",
    sql: "SELECT count(*)::int AS value FROM line_crowding WHERE rail_line_id IS NULL",
    expect: (n) => n === 0,
    warnOnly: true,
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM line_crowding", reason: "line_crowding is empty (run pnpm import:line-crowding)" },
  },
  {
    label: "station_last_train last departures before 20:00 or after 04:20 (a parse slip)",
    sql: "SELECT count(*)::int AS value FROM station_last_train WHERE last_departure_min NOT BETWEEN 1200 AND 1700",
    expect: (n) => n === 0,
    examplesSql:
      "SELECT station_group_id || ' ' || line_ja || ' ' || last_departure AS example FROM station_last_train WHERE last_departure_min NOT BETWEEN 1200 AND 1700 LIMIT 5",
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM station_last_train", reason: "station_last_train is empty (run pnpm fetch:last-train and pnpm import:last-train)" },
  },
  {
    // Warn only: coverage is Toei and JR East by design (Metro and the private railways are not public).
    label: "station groups with a last train, percent (min 20)",
    sql: "SELECT round(100.0 * count(DISTINCT t.station_group_id) / NULLIF((SELECT count(*) FROM station_groups), 0), 1)::float AS value FROM station_last_train t",
    expect: (n) => n >= 20,
    warnOnly: true,
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM station_last_train", reason: "station_last_train is empty" },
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
    skipWhenEmpty: {
      sql: "SELECT count(*)::int AS value FROM data_releases",
      reason: "no data release recorded (run pnpm derive)",
    },
  },
  {
    label: "rent_stats.market_factor outside 0.8–2.5 (the import:rent-reference clamp)",
    sql: "SELECT count(*)::int AS value FROM rent_stats WHERE market_factor NOT BETWEEN 0.8 AND 2.5",
    expect: (n) => n === 0,
    skipWhenEmpty: {
      sql: "SELECT count(*)::int AS value FROM rent_reference",
      reason: "rent_reference is empty (no market factor was fitted)",
    },
  },
  {
    label: "localities with a terrain row, percent (min 95)",
    sql: "SELECT round(100.0 * count(t.locality_id) / NULLIF(count(*), 0), 1)::float AS value FROM localities l LEFT JOIN locality_terrain t USING (locality_id)",
    expect: (n) => n >= 95,
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM locality_terrain", reason: "locality_terrain is empty (run pnpm fetch:dem and pnpm import:terrain)" },
  },
  {
    label: "locality median slope above 30 percent, or median elevation outside -10 to 120 m",
    sql: "SELECT count(*)::int AS value FROM locality_terrain WHERE slope_median_pct > 30 OR elevation_median_m NOT BETWEEN -10 AND 120",
    expect: (n) => n === 0,
    examplesSql: "SELECT locality_id || '=' || round(slope_median_pct::numeric, 1)::text AS example FROM locality_terrain WHERE slope_median_pct > 30 OR elevation_median_m NOT BETWEEN -10 AND 120 LIMIT 5",
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM locality_terrain", reason: "locality_terrain is empty" },
  },
  {
    label: "localities with a land-price trend, percent (min 80)",
    sql: "SELECT round(100.0 * count(t.locality_id) / NULLIF(count(*), 0), 1)::float AS value FROM localities l LEFT JOIN locality_land_trend t USING (locality_id)",
    expect: (n) => n >= 80,
    warnOnly: true,
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM locality_land_trend", reason: "locality_land_trend is empty (run pnpm import:land-trend)" },
  },
  {
    label: "land-price change outside -60 to +200 percent",
    sql: "SELECT count(*)::int AS value FROM locality_land_trend WHERE change_1y_pct NOT BETWEEN -60 AND 200 OR change_5y_pct NOT BETWEEN -60 AND 200 OR change_10y_pct NOT BETWEEN -60 AND 200",
    expect: (n) => n === 0,
    examplesSql: "SELECT locality_id || '=' || round(change_5y_pct::numeric, 1)::text AS example FROM locality_land_trend WHERE change_1y_pct NOT BETWEEN -60 AND 200 OR change_5y_pct NOT BETWEEN -60 AND 200 OR change_10y_pct NOT BETWEEN -60 AND 200 LIMIT 5",
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM locality_land_trend", reason: "locality_land_trend is empty" },
  },
  {
    label: "wards with building age (want 23)",
    sql: "SELECT count(*)::int AS value FROM ward_building_age WHERE median_year_built BETWEEN 1960 AND 2023",
    expect: (n) => n === 23,
    skipWhenEmpty: { sql: "SELECT count(*)::int AS value FROM ward_building_age", reason: "ward_building_age is empty (run pnpm import:building-age)" },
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env["DATABASE_URL"]) {
    console.error("DATABASE_URL is required for data:validate");
    process.exit(1);
  }
  runDataValidation().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
