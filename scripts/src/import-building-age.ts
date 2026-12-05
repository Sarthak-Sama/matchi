// Loads dwellings by period built per ward into ward_building_age (migration 0036)
// from the 2023 住宅・土地統計調査 (e-Stat table 0004021711, 住宅の建築の時期(7区分)
// 別住宅数 by 市区町村). The survey is a sample and publishes no town-level
// table, so building age is a ward figure.
//
//   pnpm import:building-age [--refresh]     # needs ESTAT_APP_ID the first time
//
// The raw JSON is cached in data/raw/estat/jutaku-2023-0004021711.json. A full reload.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PoolClient } from "pg";

import { runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";

const STATS_DATA_ID = "0004021711";
const SOURCE = "estat 住宅・土地統計調査 0004021711";
const VINTAGE = "2023";
const FIRST_WARD = 13101;
const LAST_WARD = 13123;
const RAW_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/raw/estat/jutaku-2023-0004021711.json",
);

/** Survey period codes (cat01) in order, with the years each covers (start inclusive, end exclusive). */
export const PERIODS = [
  { code: "01", key: "built_to_1970", start: 1940, end: 1971 },
  { code: "02", key: "built_1971_1980", start: 1971, end: 1981 },
  { code: "04", key: "built_1981_1990", start: 1981, end: 1991 },
  { code: "05", key: "built_1991_2000", start: 1991, end: 2001 },
  { code: "06", key: "built_2001_2010", start: 2001, end: 2011 },
  { code: "07", key: "built_2011_2020", start: 2011, end: 2021 },
  { code: "08", key: "built_2021_2023", start: 2021, end: 2023.75 },
] as const;

export interface BuildingAgeRow {
  readonly wardCode: string;
  readonly total: number;
  readonly counts: readonly number[];
  readonly shareBefore1981: number;
  readonly shareSince2001: number;
  readonly medianYearBuilt: number;
}

/** Shares and the interpolated median year from dwellings per period (same order as PERIODS). */
export function summariseBuildingAge(wardCode: string, total: number, counts: readonly number[]): BuildingAgeRow {
  const known = counts.reduce((a, b) => a + b, 0);
  if (known <= 0) throw new Error(`no dwellings with a known period in ${wardCode}`);
  let below = 0;
  let median = PERIODS[PERIODS.length - 1]!.end;
  for (let i = 0; i < PERIODS.length; i++) {
    const c = counts[i]!;
    if (c > 0 && below + c >= known / 2) {
      const p = PERIODS[i]!;
      median = p.start + ((known / 2 - below) / c) * (p.end - p.start);
      break;
    }
    below += c;
  }
  return {
    wardCode,
    total,
    counts,
    shareBefore1981: (counts[0]! + counts[1]!) / known,
    shareSince2001: (counts[4]! + counts[5]! + counts[6]!) / known,
    medianYearBuilt: Math.round(median * 10) / 10,
  };
}

interface ApiValue {
  "@area": string;
  "@cat01": string;
  $: string;
}

export function rowsFromApi(values: readonly ApiValue[]): BuildingAgeRow[] {
  const byWard = new Map<string, Map<string, number>>();
  for (const v of values) {
    const ward = Number(v["@area"]);
    if (!/^\d+$/.test(v.$) || ward < FIRST_WARD || ward > LAST_WARD) continue;
    const cells = byWard.get(v["@area"]) ?? new Map<string, number>();
    cells.set(v["@cat01"], Number(v.$));
    byWard.set(v["@area"], cells);
  }
  const rows: BuildingAgeRow[] = [];
  for (const [ward, cells] of [...byWard].sort(([a], [b]) => a.localeCompare(b))) {
    const counts = PERIODS.map((p) => cells.get(p.code));
    const total = cells.get("00");
    if (total === undefined || counts.some((c) => c === undefined)) continue;
    rows.push(summariseBuildingAge(ward, total, counts as number[]));
  }
  return rows;
}

async function loadRaw(refresh: boolean): Promise<ApiValue[]> {
  if (refresh || !existsSync(RAW_FILE)) {
    const appId = process.env["ESTAT_APP_ID"];
    if (!appId) throw new Error("ESTAT_APP_ID is not set and no cached file exists");
    const areas = Array.from({ length: LAST_WARD - FIRST_WARD + 1 }, (_, i) => String(FIRST_WARD + i)).join(",");
    const url =
      `https://api.e-stat.go.jp/rest/3.0/app/json/getStatsData?appId=${appId}&statsDataId=${STATS_DATA_ID}` +
      `&cdArea=${areas}&cdCat02=0&limit=1000&metaGetFlg=N`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`e-Stat HTTP ${String(res.status)}`);
    await mkdir(path.dirname(RAW_FILE), { recursive: true });
    await writeFile(RAW_FILE, await res.text());
  }
  const parsed = JSON.parse(await readFile(RAW_FILE, "utf8")) as {
    GET_STATS_DATA: { STATISTICAL_DATA: { DATA_INF: { VALUE: ApiValue[] } } };
  };
  return parsed.GET_STATS_DATA.STATISTICAL_DATA.DATA_INF.VALUE;
}

async function runBuildingAgeImport(client: PoolClient, args: { refresh: boolean }): Promise<ImportResult> {
  const rows = rowsFromApi(await loadRaw(args.refresh));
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
      [r.wardCode, r.total, ...r.counts, r.shareBefore1981, r.shareSince2001, r.medianYearBuilt, SOURCE, VINTAGE],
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
