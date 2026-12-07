// Loads dwellings by period built per ward into ward_building_age from the 2023
// 住宅・土地統計調査 (e-Stat table 0004021711). The survey publishes no town-level table, so
// building age is a ward figure. The first run needs ESTAT_APP_ID; the response is cached.
import path from "node:path";

import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { runImportCliIfMain } from "./lib/cli.js";
import {
  estatAppId,
  FIRST_TOKYO_WARD_CODE,
  getEstatJson,
  LAST_TOKYO_WARD_CODE,
  type EstatValue,
} from "./lib/estat.js";
import { cachedJson } from "./lib/http.js";
import type { ImportResult } from "./lib/import-run.js";

const STATS_DATA_ID = "0004021711";
const SOURCE = "estat 住宅・土地統計調査 0004021711";
const VINTAGE = "2023";
const RAW_FILE = path.join(DATA_DIR, "raw", "estat", "jutaku-2023-0004021711.json");
const TOTAL_CODE = "00";
const SURVEY_DATE_AS_YEAR = 2023.75;

/** Survey period codes (cat01) in order, with the years each covers (start inclusive, end exclusive). */
export const PERIODS = [
  { code: "01", start: 1940, end: 1971 },
  { code: "02", start: 1971, end: 1981 },
  { code: "04", start: 1981, end: 1991 },
  { code: "05", start: 1991, end: 2001 },
  { code: "06", start: 2001, end: 2011 },
  { code: "07", start: 2011, end: 2021 },
  { code: "08", start: 2021, end: SURVEY_DATE_AS_YEAR },
] as const;

type Period = (typeof PERIODS)[number];

export interface BuildingAgeRow {
  readonly wardCode: string;
  readonly total: number;
  readonly counts: readonly number[];
  readonly shareBefore1981: number;
  readonly shareSince2001: number;
  readonly medianYearBuilt: number;
}

interface StatsResponse {
  GET_STATS_DATA: { STATISTICAL_DATA: { DATA_INF: { VALUE: EstatValue[] } } };
}

function dwellingsWhere(counts: readonly number[], matches: (period: Period) => boolean): number {
  let dwellings = 0;
  PERIODS.forEach((period, index) => {
    if (matches(period)) dwellings += counts[index] ?? 0;
  });
  return dwellings;
}

/** Shares and the interpolated median year from dwellings per period (same order as PERIODS). */
export function summariseBuildingAge(
  wardCode: string,
  total: number,
  counts: readonly number[],
): BuildingAgeRow {
  const known = counts.reduce((a, b) => a + b, 0);
  if (known <= 0) throw new Error(`no dwellings with a known period in ${wardCode}`);

  let below = 0;
  let median = SURVEY_DATE_AS_YEAR;
  for (const [index, period] of PERIODS.entries()) {
    const count = counts[index] ?? 0;
    if (count > 0 && below + count >= known / 2) {
      median = period.start + ((known / 2 - below) / count) * (period.end - period.start);
      break;
    }
    below += count;
  }
  return {
    wardCode,
    total,
    counts,
    shareBefore1981: dwellingsWhere(counts, (period) => period.end <= 1981) / known,
    shareSince2001: dwellingsWhere(counts, (period) => period.start >= 2001) / known,
    medianYearBuilt: Math.round(median * 10) / 10,
  };
}

function countsByPeriod(cells: ReadonlyMap<string, number>): number[] | null {
  const counts: number[] = [];
  for (const period of PERIODS) {
    const count = cells.get(period.code);
    if (count === undefined) return null;
    counts.push(count);
  }
  return counts;
}

export function rowsFromApi(values: readonly EstatValue[]): BuildingAgeRow[] {
  const byWard = new Map<string, Map<string, number>>();
  for (const value of values) {
    const ward = Number(value["@area"]);
    const outsideTokyo = ward < FIRST_TOKYO_WARD_CODE || ward > LAST_TOKYO_WARD_CODE;
    if (!/^\d+$/.test(value.$) || outsideTokyo) continue;
    const cells = byWard.get(value["@area"]) ?? new Map<string, number>();
    cells.set(value["@cat01"], Number(value.$));
    byWard.set(value["@area"], cells);
  }

  const rows: BuildingAgeRow[] = [];
  for (const ward of Array.from(byWard.keys()).sort()) {
    const cells = byWard.get(ward) ?? new Map<string, number>();
    const total = cells.get(TOTAL_CODE);
    const counts = countsByPeriod(cells);
    if (total === undefined || counts === null) continue;
    rows.push(summariseBuildingAge(ward, total, counts));
  }
  return rows;
}

async function fetchValues(): Promise<EstatValue[]> {
  const wardCodes = Array.from(
    { length: LAST_TOKYO_WARD_CODE - FIRST_TOKYO_WARD_CODE + 1 },
    (_, index) => String(FIRST_TOKYO_WARD_CODE + index),
  );
  const response = await getEstatJson<StatsResponse>("getStatsData", {
    appId: estatAppId(),
    statsDataId: STATS_DATA_ID,
    cdArea: wardCodes.join(","),
    cdCat02: "0",
    limit: "1000",
    metaGetFlg: "N",
  });
  return response.GET_STATS_DATA.STATISTICAL_DATA.DATA_INF.VALUE;
}

async function runBuildingAgeImport(
  client: PoolClient,
  args: { refresh: boolean },
): Promise<ImportResult> {
  const values = await cachedJson(RAW_FILE, fetchValues, { refresh: args.refresh });
  const rows = rowsFromApi(values);
  const { rows: wards } = await client.query<{ ward_code: string }>("SELECT ward_code FROM wards");
  const known = new Set(wards.map((w) => w.ward_code));
  const usable = rows.filter((r) => known.has(r.wardCode));
  await client.query("DELETE FROM ward_building_age");
  for (const r of usable) {
    await client.query(
      `INSERT INTO ward_building_age (ward_code, dwellings_total, built_to_1970, built_1971_1980, built_1981_1990,
         built_1991_2000, built_2001_2010, built_2011_2020, built_2021_2023,
         share_before_1981, share_since_2001, median_year_built, source, vintage)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        r.wardCode,
        r.total,
        ...r.counts,
        r.shareBefore1981,
        r.shareSince2001,
        r.medianYearBuilt,
        SOURCE,
        VINTAGE,
      ],
    );
  }
  console.log(`import:building-age — ${String(usable.length)} of ${String(known.size)} wards`);
  return { rowsImported: usable.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:building-age",
  commandExample: "pnpm import:building-age",
  parseArgs: (argv) => ({ refresh: argv.includes("--refresh") }),
  source: () => "building-age",
  run: runBuildingAgeImport,
});
