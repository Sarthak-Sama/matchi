// Derives an empirical prior from public statistics (see derive-public-priors/derive.ts) and writes
// it in the fitted-priors schema with source "public-statistics".
//
//   pnpm derive:public-priors [--refresh] [--budget-to-rent 1.0] [--out data/public-priors.json]
//
// Needs ESTAT_APP_ID the first time; the tables are cached in data/raw/estat/public-priors.
// Writes data/public-priors.json (what FITTED_PRIORS_PATH or fit-priors --base reads) and
// data/public-priors.csv (one row per number, with its source).
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ARCHETYPES, ARCHETYPE_PRIOR_BY_LAYOUT, LAYOUT_CLASSES } from "@tokyo/shared";

import {
  ENGINE_PAID_HOURS,
  ENGINE_RENT_SHARE,
  MHLW_MONTHLY_HOURS,
  REMOTE_SHARE,
  derivePublicPriors,
  medianCommuteMinutes,
  type EstatValue,
} from "./derive-public-priors/derive.js";
import { parseFlagValue, runIfMain } from "./lib/cli.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RAW_DIR = path.join(ROOT, "data/raw/estat/public-priors");
const API = "https://api.e-stat.go.jp/rest/3.0/app/json/getStatsData";
const WARDS_AREA = "13100"; // 東京都区部 in the "21大都市" tabulation
const TABLES = {
  housing: "0004021677", // 世帯の型 x 年齢 x 延べ面積 x 所有の関係
  rentIncome: "0004021497", // 世帯の年間収入階級 x 家賃 x 所有の関係 x 従業上の地位
  commute: "0004021679", // 通勤時間 x 延べ面積 x 所有の関係 (moved in since 2019)
} as const;

interface EstatResponse {
  GET_STATS_DATA?: {
    RESULT?: { STATUS?: number; ERROR_MSG?: string };
    STATISTICAL_DATA?: { DATA_INF?: { VALUE?: EstatValue | EstatValue[] } };
  };
}

function valuesOf(response: EstatResponse): EstatValue[] {
  const data = response.GET_STATS_DATA;
  if (data?.RESULT?.STATUS !== 0) {
    throw new Error(`e-Stat error: ${data?.RESULT?.ERROR_MSG ?? "unknown"}`);
  }
  const value = data.STATISTICAL_DATA?.DATA_INF?.VALUE;
  return value === undefined ? [] : [value].flat();
}

async function table(id: string, refresh: boolean): Promise<EstatValue[]> {
  const file = path.join(RAW_DIR, `${id}-area${WARDS_AREA}.json`);
  if (!refresh && existsSync(file)) {
    return valuesOf(JSON.parse(await readFile(file, "utf8")) as EstatResponse);
  }
  const appId = process.env["ESTAT_APP_ID"] ?? "";
  if (!appId) throw new Error(`derive:public-priors needs ESTAT_APP_ID (or the cached ${file})`);
  const query = new URLSearchParams({
    appId,
    statsDataId: id,
    cdArea: WARDS_AREA,
    limit: "100000",
    lang: "J",
  });
  const res = await fetch(`${API}?${query}`);
  if (!res.ok) throw new Error(`e-Stat ${id}: HTTP ${String(res.status)}`);
  const json = (await res.json()) as EstatResponse;
  const values = valuesOf(json);
  await mkdir(RAW_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(json));
  return values;
}

const MIX_NOTES: Record<(typeof ARCHETYPES)[number], string> = {
  student: "single main earner under 25",
  young_professional: "single aged 25-64, less the remote share",
  couple: "couple only, not elderly, less the remote share",
  family: "couple with children (any age)",
  remote_worker:
    "telework share (3+ days a week) of singles 25-64 and non-elderly couples; 65+ singles, elderly couples and other household types left out",
};

const csvCell = (value: string | number): string => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

async function main(argv: readonly string[]): Promise<void> {
  const refresh = argv.includes("--refresh");
  const budgetToRent = Number(parseFlagValue(argv, "--budget-to-rent") ?? 1);
  const outJson = path.resolve(ROOT, parseFlagValue(argv, "--out") ?? "data/public-priors.json");
  const outCsv = outJson.replace(/\.json$/, ".csv");

  const [housing, rentIncome, commute] = await Promise.all([
    table(TABLES.housing, refresh),
    table(TABLES.rentIncome, refresh),
    table(TABLES.commute, refresh),
  ]);
  const { priors, scales, households } = derivePublicPriors({ housing, rentIncome, budgetToRent });

  const source = {
    housing: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.housing} (借家, 特別区部)`,
    rent: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.rentIncome} (民営借家, 雇用者, 特別区部)`,
    commute: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.commute} (民営借家, 2019年以降入居, 特別区部)`,
    telework:
      "MLIT 令和5年度 テレワーク人口実態調査 (p.10 首都圏 28.0%; p.11 週3日以上 41.7% of teleworkers)",
    hours:
      "MLIT 鉄道プロジェクトの評価手法マニュアル 表1.10 (MHLW 毎月勤労統計調査 令和4年: 136.1 h/month)",
  };
  const rows: (string | number)[][] = [
    ["parameter", "layout_class_or_scope", "value", "hand_set", "households", "source", "note"],
  ];
  for (const cls of LAYOUT_CLASSES) {
    ARCHETYPES.forEach((archetype, k) => {
      const handSet = ARCHETYPE_PRIOR_BY_LAYOUT[cls][k]!;
      rows.push([
        `mix.${archetype}`,
        cls,
        priors.mix[cls][k]!,
        handSet,
        "",
        source.housing,
        MIX_NOTES[archetype],
      ]);
    });
  }
  rows.push([
    "scaleShift.affluence",
    "all",
    priors.scaleShift.affluence,
    0,
    households,
    source.rent,
    `median rent/income ${scales.medianRentToIncome.toFixed(3)} x budget-to-rent ${String(budgetToRent)}; engine assumes ${ENGINE_RENT_SHARE.toFixed(3)}`,
  ]);
  rows.push([
    "scaleShift.timeValue",
    "all",
    priors.scaleShift.timeValue,
    0,
    "",
    source.hours,
    `ln(${String(ENGINE_PAID_HOURS)}/${String(MHLW_MONTHLY_HOURS)}) only; the 0.4 share of the wage is kept (no public statistic identifies it)`,
  ]);
  rows.push([
    "scaleShift.appetite",
    "all",
    0,
    0,
    "",
    "none",
    "no public statistic gives the yen scale of amenity weights; kept at the hand-set value",
  ]);
  const teleworkShare = Number(
    (REMOTE_SHARE.teleworkRate * REMOTE_SHARE.threeDaysPlusShare).toFixed(4),
  );
  rows.push([
    "telework.share_3plus_days",
    "Tokyo area employees",
    teleworkShare,
    "",
    "",
    source.telework,
    "national frequency split applied to the 首都圏 rate",
  ]);
  for (const [label, floor] of [
    ["one_room", "1"],
    ["mid", "2"],
    ["large_50plus", "3"],
  ] as const) {
    const c = medianCommuteMinutes(commute, { cat01: "23", cat02: "5", cat03: floor });
    rows.push([
      "reference.median_commute_minutes",
      label,
      c.median,
      "",
      c.households,
      source.commute,
      "reference only; not read by the engine",
    ]);
  }
  await mkdir(path.dirname(outJson), { recursive: true });
  await writeFile(outJson, `${JSON.stringify(priors, null, 2)}\n`);
  await writeFile(outCsv, `${rows.map((r) => r.map(csvCell).join(",")).join("\n")}\n`);
  console.log(
    `derive:public-priors -> ${path.relative(ROOT, outJson)}, ${path.relative(ROOT, outCsv)}`,
  );
  for (const cls of LAYOUT_CLASSES) {
    const shares = priors.mix[cls].map((p) => (p * 100).toFixed(1).padStart(5)).join(" ");
    console.log(`  ${cls.padEnd(9)} ${shares}  (${ARCHETYPES.join(", ")})`);
  }
  console.log(
    `  shifts: affluence ${String(priors.scaleShift.affluence)}, appetite 0, timeValue ${String(priors.scaleShift.timeValue)}; median rent/income ${scales.medianRentToIncome.toFixed(3)}`,
  );
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
