// Builds data/raw/estat/census-2020-tokyo.csv for `pnpm import:census` from the
// e-Stat API: 令和2年国勢調査 小地域集計, table 8003006792 (年齢（5歳階級、4区分）別、
// 男女別人口, 東京都). One output row per 町 (9-digit area code = ward code + 4-digit
// town code; the table already sums the chome of a town into it).
//
//   pnpm fetch:census            # needs ESTAT_APP_ID; caches the raw JSON in data/raw/estat
//   pnpm fetch:census --refresh  # ignore the cache
//
// Counts come from the "総数" rows: pop_total = 総数、年齢不詳含む, pop_0_14 = 15歳未満,
// pop_20_39 = 20-24 + 25-29 + 30-34 + 35-39, pop_65_plus = 65歳以上.
// pop_foreign is left empty: the 2020 small-area tables carry no nationality
// table (checked in the e-Stat catalogue), and the importer reads an empty cell
// as unknown, not zero. Secret cells ("-", "X", "***") are empty too, and a town
// whose total is secret is dropped.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runIfMain } from "./lib/cli.js";

const STATS_DATA_ID = "8003006792";
const API = "https://api.e-stat.go.jp/rest/3.0/app/json";
const AGE_CODES = {
  total: "0010",
  under15: "0170",
  a20: "0060",
  a25: "0070",
  a30: "0080",
  a35: "0090",
  over65: "0190",
} as const;
const FIRST_WARD = 13101;
const LAST_WARD = 13123;
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/raw/estat");
export const CSV_HEADER =
  "ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign,town_code";

export interface ApiValue {
  "@cat01": string;
  "@area": string;
  $: string;
}

/** A cell as a count, or null for the e-Stat secret/absent markers. */
export function cellCount(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

/** Turns the API values and the area names into CSV lines (header excluded). */
export function censusCsvLines(
  values: readonly ApiValue[],
  areaNames: ReadonlyMap<string, string>,
): string[] {
  const byTown = new Map<string, Map<string, number | null>>();
  for (const value of values) {
    const area = value["@area"];
    const ward = Number(area.slice(0, 5));
    if (area.length !== 9 || ward < FIRST_WARD || ward > LAST_WARD) continue;
    const cells = byTown.get(area) ?? new Map<string, number | null>();
    cells.set(value["@cat01"], cellCount(value.$));
    byTown.set(area, cells);
  }
  const lines: string[] = [];
  for (const [town, cells] of [...byTown].sort(([a], [b]) => a.localeCompare(b))) {
    const total = cells.get(AGE_CODES.total) ?? null;
    if (total === null || total <= 0) continue;
    const wardCode = town.slice(0, 5);
    const wardName = areaNames.get(wardCode) ?? "";
    const name = (areaNames.get(town) ?? "").slice(wardName.length);
    if (!name) continue;
    const twenties = [AGE_CODES.a20, AGE_CODES.a25, AGE_CODES.a30, AGE_CODES.a35].map(
      (c) => cells.get(c) ?? null,
    );
    const age20to39 = twenties.some((n) => n === null)
      ? ""
      : String(twenties.reduce<number>((s, n) => s + (n ?? 0), 0));
    const under15 = cells.get(AGE_CODES.under15) ?? null;
    const over65 = cells.get(AGE_CODES.over65) ?? null;
    lines.push([wardCode, name, total, under15 ?? "", age20to39, over65 ?? "", "", town].join(","));
  }
  return lines;
}

async function getJson(endpoint: string, params: Record<string, string>): Promise<unknown> {
  const url = new URL(`${API}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`e-Stat ${endpoint}: HTTP ${String(response.status)}`);
  return response.json();
}

async function cached<T>(file: string, refresh: boolean, load: () => Promise<T>): Promise<T> {
  if (!refresh && existsSync(file)) return JSON.parse(await readFile(file, "utf8")) as T;
  const data = await load();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data));
  return data;
}

interface MetaClass {
  "@code": string;
  "@name": string;
}
type StatsResponse = {
  GET_STATS_DATA: {
    RESULT: { STATUS: number; ERROR_MSG: string };
    STATISTICAL_DATA: { RESULT_INF: { NEXT_KEY?: number }; DATA_INF: { VALUE: ApiValue[] } };
  };
};

async function fetchValues(appId: string): Promise<ApiValue[]> {
  const values: ApiValue[] = [];
  let startPosition = 1;
  for (;;) {
    const page = (await getJson("getStatsData", {
      appId,
      statsDataId: STATS_DATA_ID,
      cdCat01: Object.values(AGE_CODES).join(","),
      cdAreaFrom: String(FIRST_WARD),
      cdAreaTo: `${String(LAST_WARD)}999999`,
      metaGetFlg: "N",
      startPosition: String(startPosition),
    })) as StatsResponse;
    const { RESULT, STATISTICAL_DATA } = page.GET_STATS_DATA;
    if (RESULT.STATUS !== 0) throw new Error(`e-Stat getStatsData: ${RESULT.ERROR_MSG}`);
    values.push(...STATISTICAL_DATA.DATA_INF.VALUE);
    const next = STATISTICAL_DATA.RESULT_INF.NEXT_KEY;
    if (next === undefined) return values;
    startPosition = next;
  }
}

async function fetchAreaNames(appId: string): Promise<Record<string, string>> {
  const meta = (await getJson("getMetaInfo", { appId, statsDataId: STATS_DATA_ID })) as {
    GET_META_INFO: {
      METADATA_INF: {
        CLASS_INF: { CLASS_OBJ: { "@id": string; CLASS: MetaClass | MetaClass[] }[] };
      };
    };
  };
  const area = meta.GET_META_INFO.METADATA_INF.CLASS_INF.CLASS_OBJ.find((o) => o["@id"] === "area");
  if (!area) throw new Error("e-Stat getMetaInfo: no area classification");
  const classes = Array.isArray(area.CLASS) ? area.CLASS : [area.CLASS];
  return Object.fromEntries(classes.map((c) => [c["@code"], c["@name"]]));
}

async function main(): Promise<void> {
  const refresh = process.argv.includes("--refresh");
  const appId = process.env["ESTAT_APP_ID"] ?? "";
  const values = await cached(
    path.join(OUT_DIR, `census-2020-${STATS_DATA_ID}.json`),
    refresh,
    () => {
      if (!appId)
        throw new Error("fetch:census needs ESTAT_APP_ID (or a cached file in data/raw/estat)");
      return fetchValues(appId);
    },
  );
  const names = await cached(
    path.join(OUT_DIR, `census-2020-${STATS_DATA_ID}-areas.json`),
    refresh,
    () => {
      if (!appId)
        throw new Error("fetch:census needs ESTAT_APP_ID (or a cached file in data/raw/estat)");
      return fetchAreaNames(appId);
    },
  );
  const lines = censusCsvLines(values, new Map(Object.entries(names)));
  const out = path.join(OUT_DIR, "census-2020-tokyo.csv");
  await writeFile(out, `${CSV_HEADER}\n${lines.join("\n")}\n`);
  console.log(
    `fetch:census — ${String(values.length)} values, ${String(lines.length)} towns -> ${out}`,
  );
}

runIfMain(import.meta.url, main);
