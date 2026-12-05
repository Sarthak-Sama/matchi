// R15: an empirical prior from public statistics, in the FittedPriors schema.
// Pure functions over e-Stat getStatsData values; the CLI (../derive-public-priors.ts)
// fetches and caches the tables and writes the files.
//
// What is derived, and what is not:
//  - the archetype mix per layout class: renting households of the 23 wards by
//    household type, age of the main earner and floor area (住宅・土地統計調査 2023,
//    table 0004021677), mapped to the five archetypes by the rules in `mixFromHousing`;
//  - the affluence shift: median rent / household income of private renters
//    (table 0004021497), against the engine's "rent is a third of pay";
//  - the time-value shift: only the paid-hours conversion (160 h in the engine
//    against MHLW's 136.1 h); the share of the wage a person puts on an hour of
//    travel (0.4) is behavioural and no statistic identifies it, so it is kept;
//  - the appetite shift stays 0: no public statistic gives the yen scale of
//    amenity weights.
import { ARCHETYPES, type Archetype, type FittedPriors, type LayoutClass, LAYOUT_CLASSES, MAX_LOG_SHIFT, MIN_ARCHETYPE_PROB } from '@tokyo/shared';

export interface EstatValue {
  [key: string]: string;
}

const num = (v: string | undefined): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0; // "-", "X", "***" are suppressed or zero cells
};

/** Looks one cell up by its class codes, e.g. cell(values, { cat01: '2', cat02: '011' }). */
export function cell(values: readonly EstatValue[], codes: Readonly<Record<string, string>>): number {
  const hit = values.find((v) => Object.entries(codes).every(([k, c]) => v[`@${k}`] === c));
  return hit ? num(hit['$']) : 0;
}

/** Engine layout class of each floor-area class of table 0004021677 (cat04). */
export const FLOOR_CLASSES: Readonly<Record<LayoutClass, readonly string[]>> = {
  one_room: ['1'], // 29 m2 or less
  mid: ['2'], // 30-49 m2
  large: ['3', '4', '5', '6'], // 50 m2 and up
};

/** Share of employed people in the Tokyo area who telework three or more days a week, as a probability. */
export interface RemoteShare {
  /** 首都圏 employees who teleworked in the last year (MLIT 令和5年度 テレワーク人口実態調査, p.10). */
  teleworkRate: number;
  /** Of teleworkers: 週5-7日 17.7%, 週4日 10.4%, 週3日 13.6% (same survey, p.11, national). */
  threeDaysPlusShare: number;
}

export const REMOTE_SHARE: RemoteShare = { teleworkRate: 0.28, threeDaysPlusShare: 0.177 + 0.104 + 0.136 };

/**
 * Archetype probabilities of one layout class from renting households (tenure
 * code '2') of table 0004021677 (cat02 household type, cat03 age of main
 * earner, cat04 floor area; cat01 tenure):
 *  - student: single, main earner under 25;
 *  - young professional: single aged 25-64, except the remote share;
 *  - couple: couple only, not elderly, except the remote share;
 *  - family: couple with children (any age), or with children and a 65+ member;
 *  - remote worker: the telework share of singles aged 25-64 and non-elderly couples.
 * Not counted: single people aged 65+, elderly couples, and the 'other'
 * household type (single parents, flat-shares, three generations), which the
 * archetypes do not describe. The rest is normalised.
 */
export function mixFromHousing(values: readonly EstatValue[], layout: LayoutClass, remote: RemoteShare = REMOTE_SHARE): number[] {
  const rw = remote.teleworkRate * remote.threeDaysPlusShare;
  let student = 0;
  let single = 0;
  let couple = 0;
  let family = 0;
  for (const floor of FLOOR_CLASSES[layout]) {
    const c = (type: string, age = '00'): number => cell(values, { cat01: '2', cat02: type, cat03: age, cat04: floor });
    const under25 = c('011', '01');
    student += under25;
    single += c('011') - under25 + c('012'); // under 30 (minus under 25) plus 30-64
    couple += c('03') - c('031');
    family += c('04') + c('05') + c('06') + c('07') + c('08') + c('09') + c('10');
  }
  const raw: Record<Archetype, number> = {
    student,
    young_professional: single * (1 - rw),
    couple: couple * (1 - rw),
    family,
    remote_worker: (single + couple) * rw,
  };
  const total = ARCHETYPES.reduce((s, a) => s + raw[a], 0);
  if (!(total > 0)) throw new Error(`no renting households for layout class ${layout}`);
  return normalise(ARCHETYPES.map((a) => raw[a] / total));
}

/** Floors every probability at MIN_ARCHETYPE_PROB and renormalises, then rounds to 4 places keeping the sum at 1. */
export function normalise(p: readonly number[]): number[] {
  const floored = p.map((x) => Math.max(x, MIN_ARCHETYPE_PROB));
  const s = floored.reduce((a, b) => a + b, 0);
  const out = floored.map((x) => Math.round((x / s) * 1e4) / 1e4);
  const drift = 1 - out.reduce((a, b) => a + b, 0);
  const top = out.indexOf(Math.max(...out));
  out[top] = Math.round((out[top]! + drift) * 1e4) / 1e4;
  return out;
}

/** Annual household income classes of table 0004021497 (cat03), in 10,000 yen; the open class is capped at 30 million. */
export const INCOME_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  '01': [0, 100], '02': [100, 150], '03': [150, 200], '04': [200, 300], '05': [300, 400], '06': [400, 500],
  '07': [500, 700], '08': [700, 1000], '09': [1000, 1500], '10': [1500, 2000], '11': [2000, 3000],
};
/** Monthly rent classes of the same table (cat04), in yen; the open class is capped at 300,000. Class 01 (no rent) is dropped. */
export const RENT_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  '02': [1, 5e3], '03': [5e3, 1e4], '04': [1e4, 1.5e4], '05': [1.5e4, 2e4], '06': [2e4, 2.5e4], '07': [2.5e4, 3e4],
  '08': [3e4, 4e4], '09': [4e4, 5e4], '10': [5e4, 6e4], '11': [6e4, 7e4], '12': [7e4, 8e4], '13': [8e4, 9e4],
  '14': [9e4, 1e5], '15': [1e5, 1.1e5], '16': [1.1e5, 1.2e5], '17': [1.2e5, 1.5e5], '18': [1.5e5, 2e5], '19': [2e5, 3e5],
};

const SUBPOINTS = 8;

/** Weighted quantiles of monthly rent / monthly household income over the income x rent cells (uniform within each class). */
export function rentToIncomeQuantiles(values: readonly EstatValue[], probs: readonly number[], codes: Readonly<Record<string, string>>): { quantiles: number[]; households: number } {
  const pts: [number, number][] = [];
  let households = 0;
  for (const v of values) {
    if (Object.entries(codes).some(([k, c]) => v[`@${k}`] !== c)) continue;
    const inc = INCOME_BANDS[v['@cat03'] ?? ''];
    const rent = RENT_BANDS[v['@cat04'] ?? ''];
    const n = num(v['$']);
    if (!inc || !rent || !(n > 0)) continue;
    households += n;
    for (let i = 0; i < SUBPOINTS; i++) {
      const monthlyIncome = ((inc[0] + ((inc[1] - inc[0]) * (i + 0.5)) / SUBPOINTS) * 1e4) / 12;
      for (let k = 0; k < SUBPOINTS; k++) {
        const monthlyRent = rent[0] + ((rent[1] - rent[0]) * (k + 0.5)) / SUBPOINTS;
        pts.push([monthlyRent / Math.max(monthlyIncome, 1), n / (SUBPOINTS * SUBPOINTS)]);
      }
    }
  }
  if (pts.length === 0) throw new Error('no income x rent cells');
  pts.sort((a, b) => a[0] - b[0]);
  const total = pts.reduce((s, p) => s + p[1], 0);
  const quantiles = probs.map((q) => {
    let acc = 0;
    for (const p of pts) {
      acc += p[1];
      if (acc >= q * total) return p[0];
    }
    return pts[pts.length - 1]![0];
  });
  return { quantiles, households };
}

/** The engine's hand-set assumptions the shifts are measured against (belief.ts: C_T_DIVISOR = 133 = 3 x 160 x 0.4 / ... ). */
export const ENGINE_RENT_SHARE = 1 / 3;
export const ENGINE_PAID_HOURS = 160;
/** MHLW 毎月勤労統計調査 令和4年, national, firms of 5+ employees: monthly total hours worked (via MLIT 鉄道プロジェクトの評価手法マニュアル 表1.10). */
export const MHLW_MONTHLY_HOURS = 136.1;

const clampShift = (x: number): number => Math.max(-MAX_LOG_SHIFT, Math.min(MAX_LOG_SHIFT, x));
const round3 = (x: number): number => Math.round(x * 1e3) / 1e3;

export interface DerivedScales {
  medianRentToIncome: number;
  /** Median of stated budget / income that the shift assumes (median rent x budgetToRent). */
  budgetToIncome: number;
  affluence: number;
  timeValue: number;
}

/**
 * Log shifts on the engine's medians. A budget is the cap a person states, and
 * rent paid is what the statistic holds; `budgetToRent` (1 = the cap is the rent
 * paid) links them. Affluence = ln((1/3) / (budget / income)): a median renter
 * who pays 21% of income has 1.58x the pay the engine assumes for the same budget.
 */
export function scalesFromRentToIncome(medianRentToIncome: number, budgetToRent = 1): DerivedScales {
  const budgetToIncome = medianRentToIncome * budgetToRent;
  return {
    medianRentToIncome,
    budgetToIncome,
    affluence: round3(clampShift(Math.log(ENGINE_RENT_SHARE / budgetToIncome))),
    timeValue: round3(clampShift(Math.log(ENGINE_PAID_HOURS / MHLW_MONTHLY_HOURS))),
  };
}

/** Median commute minutes of employed main earners who moved in since 2019, from the class counts of table 0004021679 (cat04 codes 2-8). */
const COMMUTE_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  '2': [0, 15], '3': [15, 30], '4': [30, 45], '5': [45, 60], '6': [60, 90], '7': [90, 120], '8': [120, 180],
};
export function medianCommuteMinutes(values: readonly EstatValue[], codes: Readonly<Record<string, string>>): { median: number; households: number } {
  const bands = Object.entries(COMMUTE_BANDS).map(([code, range]) => ({ range, n: cell(values, { ...codes, cat04: code }) }));
  const total = bands.reduce((s, b) => s + b.n, 0);
  if (!(total > 0)) throw new Error('no commute counts');
  let acc = 0;
  for (const b of bands) {
    if (acc + b.n >= total / 2) return { median: round3(b.range[0] + ((total / 2 - acc) / b.n) * (b.range[1] - b.range[0])), households: total };
    acc += b.n;
  }
  return { median: 180, households: total };
}

export interface PublicPriorsInput {
  housing: readonly EstatValue[];
  rentIncome: readonly EstatValue[];
  budgetToRent?: number;
  remote?: RemoteShare;
  derivedAt?: string;
}

/** The priors file, with the numbers it was built from in `info`. */
export function derivePublicPriors(input: PublicPriorsInput): FittedPriors {
  const mix = Object.fromEntries(LAYOUT_CLASSES.map((c) => [c, mixFromHousing(input.housing, c, input.remote)])) as FittedPriors['mix'];
  const ri = rentToIncomeQuantiles(input.rentIncome, [0.1, 0.25, 0.5, 0.75, 0.9], { cat01: '3', cat02: '2' });
  const scales = scalesFromRentToIncome(ri.quantiles[2]!, input.budgetToRent ?? 1);
  return {
    kind: 'matchi-fitted-priors',
    version: 'public-statistics-2023',
    fitted: true,
    source: 'public-statistics',
    sessions: 0,
    mix,
    scaleShift: { affluence: scales.affluence, appetite: 0, timeValue: scales.timeValue },
    ...(input.derivedAt ? { fittedAt: input.derivedAt } : {}),
    info: {
      scope: '23 wards (特別区部), renting households; 住宅・土地統計調査 2023',
      rentToIncomeQuantiles: Object.fromEntries([0.1, 0.25, 0.5, 0.75, 0.9].map((p, i) => [`p${String(p * 100)}`, round3(ri.quantiles[i]!)])),
      privateRenterEmployeeHouseholds: ri.households,
      budgetToRent: input.budgetToRent ?? 1,
      ...scales,
      remoteWorkerShareOfWorkingAdults: round3((input.remote ?? REMOTE_SHARE).teleworkRate * (input.remote ?? REMOTE_SHARE).threeDaysPlusShare),
    },
  };
}
