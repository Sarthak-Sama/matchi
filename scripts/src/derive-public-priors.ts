// R15: derives an empirical prior from public statistics (see derive-public-priors/derive.ts)
// and writes it in the fitted-priors schema with source "public-statistics".
//
//   pnpm derive:public-priors [--refresh] [--budget-to-rent 1.0] [--out data/public-priors.json]
//
// Needs ESTAT_APP_ID the first time (tables are cached in data/raw/estat/public-priors).
// Writes data/public-priors.json (what FITTED_PRIORS_PATH or fit-priors --base reads)
// and data/public-priors.csv (one row per number, with its source).
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARCHETYPES, ARCHETYPE_PRIOR_BY_LAYOUT, LAYOUT_CLASSES } from '@tokyo/shared';

import {
  ENGINE_PAID_HOURS, ENGINE_RENT_SHARE, MHLW_MONTHLY_HOURS, REMOTE_SHARE, derivePublicPriors, medianCommuteMinutes,
  type EstatValue,
} from './derive-public-priors/derive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RAW_DIR = path.join(ROOT, 'data/raw/estat/public-priors');
const API = 'https://api.e-stat.go.jp/rest/3.0/app/json/getStatsData';
const WARDS_AREA = '13100'; // 東京都区部 in the "21大都市" tabulation
const TABLES = {
  housing: '0004021677', // 世帯の型 x 年齢 x 延べ面積 x 所有の関係
  rentIncome: '0004021497', // 世帯の年間収入階級 x 家賃 x 所有の関係 x 従業上の地位
  commute: '0004021679', // 通勤時間 x 延べ面積 x 所有の関係 (moved in since 2019)
} as const;

async function table(id: string, refresh: boolean): Promise<EstatValue[]> {
  const file = path.join(RAW_DIR, `${id}-area${WARDS_AREA}.json`);
  if (!refresh && existsSync(file)) return valuesOf(JSON.parse(await readFile(file, 'utf8')));
  const appId = process.env['ESTAT_APP_ID'] ?? '';
  if (!appId) throw new Error(`derive:public-priors needs ESTAT_APP_ID (or the cached ${file})`);
  const url = new URL(API);
  for (const [k, v] of Object.entries({ appId, statsDataId: id, cdArea: WARDS_AREA, limit: '100000', lang: 'J' })) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`e-Stat ${id}: HTTP ${String(res.status)}`);
  const json = (await res.json()) as unknown;
  const values = valuesOf(json); // throws on an error status
  await mkdir(RAW_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(json));
  return values;
}

function valuesOf(json: unknown): EstatValue[] {
  const r = (json as { GET_STATS_DATA?: { RESULT?: { STATUS?: number; ERROR_MSG?: string }; STATISTICAL_DATA?: { DATA_INF?: { VALUE?: EstatValue | EstatValue[] } } } }).GET_STATS_DATA;
  if (r?.RESULT?.STATUS !== 0) throw new Error(`e-Stat error: ${r?.RESULT?.ERROR_MSG ?? 'unknown'}`);
  const v = r.STATISTICAL_DATA?.DATA_INF?.VALUE;
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

const MIX_NOTES: Record<(typeof ARCHETYPES)[number], string> = {
  student: 'single main earner under 25',
  young_professional: 'single aged 25-64, less the remote share',
  couple: 'couple only, not elderly, less the remote share',
  family: 'couple with children (any age)',
  remote_worker: 'telework share (3+ days a week) of singles 25-64 and non-elderly couples; 65+ singles, elderly couples and other household types left out',
};

const csvCell = (s: string | number): string => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

async function main(): Promise<void> {
  const arg = (name: string): string | undefined => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const refresh = process.argv.includes('--refresh');
  const budgetToRent = Number(arg('--budget-to-rent') ?? 1);
  const outJson = path.resolve(ROOT, arg('--out') ?? 'data/public-priors.json');
  const outCsv = outJson.replace(/\.json$/, '.csv');

  const [housing, rentIncome, commute] = await Promise.all([table(TABLES.housing, refresh), table(TABLES.rentIncome, refresh), table(TABLES.commute, refresh)]);
  const priors = derivePublicPriors({ housing, rentIncome, budgetToRent });
  const info = priors.info as Record<string, number>;

  const S = {
    housing: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.housing} (借家, 特別区部)`,
    rent: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.rentIncome} (民営借家, 雇用者, 特別区部)`,
    commute: `e-Stat 住宅・土地統計調査 令和5年 ${TABLES.commute} (民営借家, 2019年以降入居, 特別区部)`,
    telework: 'MLIT 令和5年度 テレワーク人口実態調査 (p.10 首都圏 28.0%; p.11 週3日以上 41.7% of teleworkers)',
    hours: 'MLIT 鉄道プロジェクトの評価手法マニュアル 表1.10 (MHLW 毎月勤労統計調査 令和4年: 136.1 h/month)',
  };
  const rows: (string | number)[][] = [['parameter', 'layout_class_or_scope', 'value', 'hand_set', 'households', 'source', 'note']];
  for (const cls of LAYOUT_CLASSES) {
    ARCHETYPES.forEach((a, k) => {
      rows.push([`mix.${a}`, cls, priors.mix[cls][k]!, ARCHETYPE_PRIOR_BY_LAYOUT[cls][k]!, '', S.housing, MIX_NOTES[a]]);
    });
  }
  rows.push(['scaleShift.affluence', 'all', priors.scaleShift.affluence, 0, info['privateRenterEmployeeHouseholds']!, S.rent, `median rent/income ${info['medianRentToIncome']!.toFixed(3)} x budget-to-rent ${String(budgetToRent)}; engine assumes ${ENGINE_RENT_SHARE.toFixed(3)}`]);
  rows.push(['scaleShift.timeValue', 'all', priors.scaleShift.timeValue, 0, '', S.hours, `ln(${String(ENGINE_PAID_HOURS)}/${String(MHLW_MONTHLY_HOURS)}) only; the 0.4 share of the wage is kept (no public statistic identifies it)`]);
  rows.push(['scaleShift.appetite', 'all', 0, 0, '', 'none', 'no public statistic gives the yen scale of amenity weights; kept at the hand-set value']);
  rows.push(['telework.share_3plus_days', 'Tokyo area employees', Number((REMOTE_SHARE.teleworkRate * REMOTE_SHARE.threeDaysPlusShare).toFixed(4)), '', '', S.telework, 'national frequency split applied to the 首都圏 rate']);
  for (const [label, floor] of [['one_room', '1'], ['mid', '2'], ['large_50plus', '3']] as const) {
    const c = medianCommuteMinutes(commute, { cat01: '23', cat02: '5', cat03: floor });
    rows.push(['reference.median_commute_minutes', label, c.median, '', c.households, S.commute, 'reference only; not read by the engine']);
  }
  await mkdir(path.dirname(outJson), { recursive: true });
  await writeFile(outJson, `${JSON.stringify(priors, null, 2)}\n`);
  await writeFile(outCsv, `${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`);
  console.log(`derive:public-priors -> ${path.relative(ROOT, outJson)}, ${path.relative(ROOT, outCsv)}`);
  for (const cls of LAYOUT_CLASSES) console.log(`  ${cls.padEnd(9)} ${priors.mix[cls].map((p) => (p * 100).toFixed(1).padStart(5)).join(' ')}  (${ARCHETYPES.join(', ')})`);
  console.log(`  shifts: affluence ${String(priors.scaleShift.affluence)}, appetite 0, timeValue ${String(priors.scaleShift.timeValue)}; median rent/income ${info['medianRentToIncome']!.toFixed(3)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
