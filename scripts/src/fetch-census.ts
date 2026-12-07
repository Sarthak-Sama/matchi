// Builds data/raw/estat/census-2020-tokyo.csv for `pnpm import:census` from the e-Stat API:
// 令和2年国勢調査 小地域集計, one row per 町 (the table already sums the chome of a town).
// pop_foreign is empty: the 2020 small-area tables have no nationality table. Secret cells
// ("-", "X", "***") are empty too, and a town whose total is secret is dropped.
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { DATA_DIR } from "./data-catalog.js";
import { runIfMain } from "./lib/cli.js";
import { toCsv } from "./lib/csv.js";
import {
  estatAppId,
  FIRST_TOKYO_WARD_CODE,
  getEstatJson,
  LAST_TOKYO_WARD_CODE,
  type EstatValue,
} from "./lib/estat.js";
import { cachedJson } from "./lib/http.js";

const STATS_DATA_ID = "8003006792";
const AGE_CODES = {
  total: "0010",
  under15: "0170",
  a20: "0060",
  a25: "0070",
  a30: "0080",
  a35: "0090",
  over65: "0190",
} as const;
const OUT_DIR = path.join(DATA_DIR, "raw", "estat");
const CSV_HEADER =
  "ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign,town_code";

interface MetaClass {
  "@code": string;
  "@name": string;
}

interface StatsResponse {
  GET_STATS_DATA: {
    RESULT: { STATUS: number; ERROR_MSG: string };
    STATISTICAL_DATA: { RESULT_INF: { NEXT_KEY?: number }; DATA_INF: { VALUE: EstatValue[] } };
  };
}

interface MetaResponse {
  GET_META_INFO: {
    METADATA_INF: {
      CLASS_INF: { CLASS_OBJ: { "@id": string; CLASS: MetaClass | MetaClass[] }[] };
    };
  };
}

/** A cell as a count, or null for the e-Stat secret/absent markers. */
export function cellCount(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

/** The sum of the cells under `codes`, or null when any of them is missing. */
function sumOrNull(
  cells: ReadonlyMap<string, number | null>,
  codes: readonly string[],
): number | null {
  let sum = 0;
  for (const code of codes) {
    const count = cells.get(code) ?? null;
    if (count === null) return null;
    sum += count;
  }
  return sum;
}

function groupByTown(values: readonly EstatValue[]): Map<string, Map<string, number | null>> {
  const byTown = new Map<string, Map<string, number | null>>();
  for (const value of values) {
    const area = value["@area"];
    const ward = Number(area.slice(0, 5));
    if (area.length !== 9 || ward < FIRST_TOKYO_WARD_CODE || ward > LAST_TOKYO_WARD_CODE) continue;
    const cells = byTown.get(area) ?? new Map<string, number | null>();
    cells.set(value["@cat01"], cellCount(value.$));
    byTown.set(area, cells);
  }
  return byTown;
}

/** Turns the API values and the area names into CSV rows (header excluded). */
export function censusCsvRows(
  values: readonly EstatValue[],
  areaNames: ReadonlyMap<string, string>,
): (string | number)[][] {
  const byTown = groupByTown(values);
  const rows: (string | number)[][] = [];
  for (const town of Array.from(byTown.keys()).sort()) {
    const cells = byTown.get(town) ?? new Map<string, number | null>();
    const total = cells.get(AGE_CODES.total) ?? null;
    if (total === null || total <= 0) continue;
    const wardCode = town.slice(0, 5);
    const wardName = areaNames.get(wardCode) ?? "";
    const name = (areaNames.get(town) ?? "").slice(wardName.length);
    if (!name) continue;
    const age20to39 = sumOrNull(cells, [
      AGE_CODES.a20,
      AGE_CODES.a25,
      AGE_CODES.a30,
      AGE_CODES.a35,
    ]);
    const under15 = cells.get(AGE_CODES.under15) ?? null;
    const over65 = cells.get(AGE_CODES.over65) ?? null;
    rows.push([wardCode, name, total, under15 ?? "", age20to39 ?? "", over65 ?? "", "", town]);
  }
  return rows;
}

async function fetchValues(appId: string): Promise<EstatValue[]> {
  const values: EstatValue[] = [];
  let startPosition = 1;
  for (;;) {
    const page = await getEstatJson<StatsResponse>("getStatsData", {
      appId,
      statsDataId: STATS_DATA_ID,
      cdCat01: Object.values(AGE_CODES).join(","),
      cdAreaFrom: String(FIRST_TOKYO_WARD_CODE),
      cdAreaTo: `${String(LAST_TOKYO_WARD_CODE)}999999`,
      metaGetFlg: "N",
      startPosition: String(startPosition),
    });
    const { RESULT, STATISTICAL_DATA } = page.GET_STATS_DATA;
    if (RESULT.STATUS !== 0) throw new Error(`e-Stat getStatsData: ${RESULT.ERROR_MSG}`);
    values.push(...STATISTICAL_DATA.DATA_INF.VALUE);
    const next = STATISTICAL_DATA.RESULT_INF.NEXT_KEY;
    if (next === undefined) return values;
    startPosition = next;
  }
}

async function fetchAreaNames(appId: string): Promise<Record<string, string>> {
  const meta = await getEstatJson<MetaResponse>("getMetaInfo", {
    appId,
    statsDataId: STATS_DATA_ID,
  });
  const classObjects = meta.GET_META_INFO.METADATA_INF.CLASS_INF.CLASS_OBJ;
  const area = classObjects.find((o) => o["@id"] === "area");
  if (!area) throw new Error("e-Stat getMetaInfo: no area classification");
  const classes = Array.isArray(area.CLASS) ? area.CLASS : [area.CLASS];
  return Object.fromEntries(classes.map((c) => [c["@code"], c["@name"]]));
}

async function main(): Promise<void> {
  const refresh = process.argv.includes("--refresh");
  const values = await cachedJson(
    path.join(OUT_DIR, `census-2020-${STATS_DATA_ID}.json`),
    () => fetchValues(estatAppId()),
    { refresh },
  );
  const names = await cachedJson(
    path.join(OUT_DIR, `census-2020-${STATS_DATA_ID}-areas.json`),
    () => fetchAreaNames(estatAppId()),
    { refresh },
  );
  const rows = censusCsvRows(values, new Map(Object.entries(names)));
  const out = path.join(OUT_DIR, "census-2020-tokyo.csv");
  await writeFile(out, toCsv(CSV_HEADER, rows));
  console.log(
    `fetch:census — ${String(values.length)} values, ${String(rows.length)} towns -> ${out}`,
  );
}

runIfMain(import.meta.url, main);
