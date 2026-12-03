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
}

const GOLDEN_REFERENCE_MAX_MAE_MINUTES = 4;

const EMPTY_REFERENCE_SET = {
  sql: "SELECT count(*)::int AS value FROM commute_reference",
  reason: "commute_reference is empty (run pnpm import:commute-reference)",
};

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
      if (!check.expect(value)) failures.push(await describeFailure(pool, check, value));
      else console.log(`data:validate — ok: ${check.label} (${String(value)})`);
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
