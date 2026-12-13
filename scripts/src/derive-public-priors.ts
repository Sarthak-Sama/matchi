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
  type DerivedPublicPriors,
  type EstatValue,
} from "./derive-public-priors/derive.js";
import { parseFlagValue, runIfMain } from "./lib/cli.js";
import { toCsvLine } from "./lib/csv.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RAW_DIR = path.join(ROOT, "data/raw/estat/public-priors");
const API = "https://api.e-stat.go.jp/rest/3.0/app/json/getStatsData";
const WARDS_AREA = "13100";
const TABLES = {
  housing: "0004021677",
  rentIncome: "0004021497",
  commute: "0004021679",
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

const SOURCES = {
  housing: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.housing} (借家, 特別区部)`,
  rent: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.rentIncome} (民営借家, 雇用者, 特別区部)`,
  commute: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.commute} (民営借家, 2019年以降入居, 特別区部)`,
  telework:
    "MLIT 令和5年度 テレワーク人口実態調査 (p.10 首都圏 28.0%; p.11 週3日以上 41.7% of teleworkers)",
  hours:
    "MLIT 鉄道プロジェクトの評価手法マニュアル 表1.10 (MHLW 毎月勤労統計調査 令和4年: 136.1 h/month)",
};

const COMMUTE_FLOORS = [
  ["one_room", "1"],
  ["mid", "2"],
  ["large_50plus", "3"],
] as const;

type CsvRow = (string | number)[];

const CSV_HEADER: CsvRow = [
  "parameter",
  "layout_class_or_scope",
  "value",
  "hand_set",
  "households",
  "source",
  "note",
];

function mixRows({ priors }: DerivedPublicPriors): CsvRow[] {
  return LAYOUT_CLASSES.flatMap((layoutClass) =>
    ARCHETYPES.map((archetype, index): CsvRow => [
      `mix.${archetype}`,
      layoutClass,
      priors.mix[layoutClass][index]!,
      ARCHETYPE_PRIOR_BY_LAYOUT[layoutClass][index]!,
      "",
      SOURCES.housing,
      MIX_NOTES[archetype],
    ]),
  );
}

function scaleShiftRows(
  { priors, scales, households }: DerivedPublicPriors,
  budgetToRent: number,
): CsvRow[] {
  return [
    [
      "scaleShift.affluence",
      "all",
      priors.scaleShift.affluence,
      0,
      households,
      SOURCES.rent,
      `median rent/income ${scales.medianRentToIncome.toFixed(3)} x budget-to-rent ${String(budgetToRent)}; engine assumes ${ENGINE_RENT_SHARE.toFixed(3)}`,
    ],
    [
      "scaleShift.timeValue",
      "all",
      priors.scaleShift.timeValue,
      0,
      "",
      SOURCES.hours,
      `ln(${String(ENGINE_PAID_HOURS)}/${String(MHLW_MONTHLY_HOURS)}) only; the 0.4 share of the wage is kept (no public statistic identifies it)`,
    ],
    [
      "scaleShift.appetite",
      "all",
      0,
      0,
      "",
      "none",
      "no public statistic gives the yen scale of amenity weights; kept at the hand-set value",
    ],
  ];
}

function teleworkRow(): CsvRow {
  const teleworkShare = Number(
    (REMOTE_SHARE.teleworkRate * REMOTE_SHARE.threeDaysPlusShare).toFixed(4),
  );
  return [
    "telework.share_3plus_days",
    "Tokyo area employees",
    teleworkShare,
    "",
    "",
    SOURCES.telework,
    "national frequency split applied to the 首都圏 rate",
  ];
}

function commuteRows(commute: readonly EstatValue[]): CsvRow[] {
  return COMMUTE_FLOORS.map(([label, floor]) => {
    const { median, households } = medianCommuteMinutes(commute, {
      cat01: "23",
      cat02: "5",
      cat03: floor,
    });
    return [
      "reference.median_commute_minutes",
      label,
      median,
      "",
      households,
      SOURCES.commute,
      "reference only; not read by the engine",
    ];
  });
}

function printSummary({ priors, scales }: DerivedPublicPriors, outJson: string, outCsv: string) {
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
  const derived = derivePublicPriors({ housing, rentIncome, budgetToRent });

  const rows = [
    CSV_HEADER,
    ...mixRows(derived),
    ...scaleShiftRows(derived, budgetToRent),
    teleworkRow(),
    ...commuteRows(commute),
  ];
  await mkdir(path.dirname(outJson), { recursive: true });
  await writeFile(outJson, `${JSON.stringify(derived.priors, null, 2)}\n`);
  await writeFile(outCsv, `${rows.map(toCsvLine).join("\n")}\n`);
  printSummary(derived, outJson, outCsv);
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
