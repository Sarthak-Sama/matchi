import {
  ARCHETYPES,
  type Archetype,
  type FittedPriors,
  type LayoutClass,
  LAYOUT_CLASSES,
  MAX_LOG_SHIFT,
  MIN_ARCHETYPE_PROB,
} from "@tokyo/shared";

export interface EstatValue {
  [key: string]: string;
}

const num = (v: string | undefined): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function cell(
  values: readonly EstatValue[],
  codes: Readonly<Record<string, string>>,
): number {
  const hit = values.find((v) => Object.entries(codes).every(([k, c]) => v[`@${k}`] === c));
  return hit ? num(hit["$"]) : 0;
}

const FAMILY_HOUSEHOLD_TYPES = ["04", "05", "06", "07", "08", "09", "10"] as const;

export const FLOOR_CLASSES: Readonly<Record<LayoutClass, readonly string[]>> = {
  one_room: ["1"],
  mid: ["2"],
  large: ["3", "4", "5", "6"],
};

export interface RemoteShare {
  teleworkRate: number;
  threeDaysPlusShare: number;
}

export const REMOTE_SHARE: RemoteShare = {
  teleworkRate: 0.28,
  threeDaysPlusShare: 0.177 + 0.104 + 0.136,
};

export function mixFromHousing(
  values: readonly EstatValue[],
  layout: LayoutClass,
  remote: RemoteShare = REMOTE_SHARE,
): number[] {
  const remoteShare = remote.teleworkRate * remote.threeDaysPlusShare;
  let student = 0;
  let single = 0;
  let couple = 0;
  let family = 0;
  for (const floor of FLOOR_CLASSES[layout]) {
    const households = (type: string, age = "00"): number =>
      cell(values, { cat01: "2", cat02: type, cat03: age, cat04: floor });
    const under25 = households("011", "01");
    student += under25;
    single += households("011") - under25 + households("012");
    couple += households("03") - households("031");
    for (const type of FAMILY_HOUSEHOLD_TYPES) family += households(type);
  }
  const raw: Record<Archetype, number> = {
    student,
    young_professional: single * (1 - remoteShare),
    couple: couple * (1 - remoteShare),
    family,
    remote_worker: (single + couple) * remoteShare,
  };
  const total = ARCHETYPES.reduce((s, a) => s + raw[a], 0);
  if (!(total > 0)) throw new Error(`no renting households for layout class ${layout}`);
  return normalise(ARCHETYPES.map((a) => raw[a] / total));
}

export function normalise(p: readonly number[]): number[] {
  const floored = p.map((x) => Math.max(x, MIN_ARCHETYPE_PROB));
  const s = floored.reduce((a, b) => a + b, 0);
  const out = floored.map((x) => Math.round((x / s) * 1e4) / 1e4);
  const drift = 1 - out.reduce((a, b) => a + b, 0);
  const top = out.indexOf(Math.max(...out));
  out[top] = Math.round((out[top]! + drift) * 1e4) / 1e4;
  return out;
}

export const INCOME_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  "01": [0, 100],
  "02": [100, 150],
  "03": [150, 200],
  "04": [200, 300],
  "05": [300, 400],
  "06": [400, 500],
  "07": [500, 700],
  "08": [700, 1000],
  "09": [1000, 1500],
  "10": [1500, 2000],
  "11": [2000, 3000],
};
export const RENT_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  "02": [1, 5e3],
  "03": [5e3, 1e4],
  "04": [1e4, 1.5e4],
  "05": [1.5e4, 2e4],
  "06": [2e4, 2.5e4],
  "07": [2.5e4, 3e4],
  "08": [3e4, 4e4],
  "09": [4e4, 5e4],
  "10": [5e4, 6e4],
  "11": [6e4, 7e4],
  "12": [7e4, 8e4],
  "13": [8e4, 9e4],
  "14": [9e4, 1e5],
  "15": [1e5, 1.1e5],
  "16": [1.1e5, 1.2e5],
  "17": [1.2e5, 1.5e5],
  "18": [1.5e5, 2e5],
  "19": [2e5, 3e5],
};

const SUBPOINTS = 8;

export function rentToIncomeQuantiles(
  values: readonly EstatValue[],
  probs: readonly number[],
  codes: Readonly<Record<string, string>>,
): { quantiles: number[]; households: number } {
  const weightedRatios: [number, number][] = [];
  let households = 0;
  for (const v of values) {
    if (Object.entries(codes).some(([k, c]) => v[`@${k}`] !== c)) continue;
    const incomeBand = INCOME_BANDS[v["@cat03"] ?? ""];
    const rentBand = RENT_BANDS[v["@cat04"] ?? ""];
    const cellHouseholds = num(v["$"]);
    if (!incomeBand || !rentBand || !(cellHouseholds > 0)) continue;
    households += cellHouseholds;
    for (let i = 0; i < SUBPOINTS; i++) {
      const monthlyIncome =
        ((incomeBand[0] + ((incomeBand[1] - incomeBand[0]) * (i + 0.5)) / SUBPOINTS) * 1e4) / 12;
      for (let k = 0; k < SUBPOINTS; k++) {
        const monthlyRent = rentBand[0] + ((rentBand[1] - rentBand[0]) * (k + 0.5)) / SUBPOINTS;
        weightedRatios.push([
          monthlyRent / Math.max(monthlyIncome, 1),
          cellHouseholds / (SUBPOINTS * SUBPOINTS),
        ]);
      }
    }
  }
  if (weightedRatios.length === 0) throw new Error("no income x rent cells");
  weightedRatios.sort((a, b) => a[0] - b[0]);
  const total = weightedRatios.reduce((sum, point) => sum + point[1], 0);
  const quantiles = probs.map((q) => {
    let cumulative = 0;
    for (const point of weightedRatios) {
      cumulative += point[1];
      if (cumulative >= q * total) return point[0];
    }
    return weightedRatios[weightedRatios.length - 1]![0];
  });
  return { quantiles, households };
}

export const ENGINE_RENT_SHARE = 1 / 3;
export const ENGINE_PAID_HOURS = 160;
export const MHLW_MONTHLY_HOURS = 136.1;

const clampShift = (x: number): number => Math.max(-MAX_LOG_SHIFT, Math.min(MAX_LOG_SHIFT, x));
const round3 = (x: number): number => Math.round(x * 1e3) / 1e3;

export interface DerivedScales {
  medianRentToIncome: number;
  budgetToIncome: number;
  affluence: number;
  timeValue: number;
}

export function scalesFromRentToIncome(
  medianRentToIncome: number,
  budgetToRent = 1,
): DerivedScales {
  const budgetToIncome = medianRentToIncome * budgetToRent;
  return {
    medianRentToIncome,
    budgetToIncome,
    affluence: round3(clampShift(Math.log(ENGINE_RENT_SHARE / budgetToIncome))),
    timeValue: round3(clampShift(Math.log(ENGINE_PAID_HOURS / MHLW_MONTHLY_HOURS))),
  };
}

const ONE_WAY_COMMUTE_MINUTE_BANDS_BY_CAT04: Readonly<Record<string, readonly [number, number]>> = {
  "2": [0, 15],
  "3": [15, 30],
  "4": [30, 45],
  "5": [45, 60],
  "6": [60, 90],
  "7": [90, 120],
  "8": [120, 180],
};

export function medianCommuteMinutes(
  values: readonly EstatValue[],
  codes: Readonly<Record<string, string>>,
): { median: number; households: number } {
  const bands = Object.entries(ONE_WAY_COMMUTE_MINUTE_BANDS_BY_CAT04).map(([code, range]) => ({
    range,
    n: cell(values, { ...codes, cat04: code }),
  }));
  const total = bands.reduce((s, b) => s + b.n, 0);
  if (!(total > 0)) throw new Error("no commute counts");
  let below = 0;
  for (const band of bands) {
    if (below + band.n >= total / 2) {
      const [from, to] = band.range;
      return {
        median: round3(from + ((total / 2 - below) / band.n) * (to - from)),
        households: total,
      };
    }
    below += band.n;
  }
  return { median: bands.at(-1)!.range[1], households: total };
}

export interface PublicPriorsInput {
  housing: readonly EstatValue[];
  rentIncome: readonly EstatValue[];
  budgetToRent?: number;
  remote?: RemoteShare;
  derivedAt?: string;
}

export interface DerivedPublicPriors {
  priors: FittedPriors;
  scales: DerivedScales;
  households: number;
}

export function derivePublicPriors(input: PublicPriorsInput): DerivedPublicPriors {
  const mix = Object.fromEntries(
    LAYOUT_CLASSES.map((c) => [c, mixFromHousing(input.housing, c, input.remote)]),
  ) as FittedPriors["mix"];
  const rentToIncome = rentToIncomeQuantiles(input.rentIncome, [0.1, 0.25, 0.5, 0.75, 0.9], {
    cat01: "3",
    cat02: "2",
  });
  const scales = scalesFromRentToIncome(rentToIncome.quantiles[2]!, input.budgetToRent ?? 1);
  const priors: FittedPriors = {
    kind: "matchi-fitted-priors",
    version: "public-statistics-2023",
    fitted: true,
    source: "public-statistics",
    sessions: 0,
    mix,
    scaleShift: { affluence: scales.affluence, appetite: 0, timeValue: scales.timeValue },
    ...(input.derivedAt ? { fittedAt: input.derivedAt } : {}),
    info: {
      scope: "23 wards (特別区部), renting households; 住宅・土地統計調査 2023",
      rentToIncomeQuantiles: Object.fromEntries(
        [0.1, 0.25, 0.5, 0.75, 0.9].map((p, i) => [
          `p${String(p * 100)}`,
          round3(rentToIncome.quantiles[i]!),
        ]),
      ),
      privateRenterEmployeeHouseholds: rentToIncome.households,
      budgetToRent: input.budgetToRent ?? 1,
      ...scales,
      remoteWorkerShareOfWorkingAdults: round3(
        (input.remote ?? REMOTE_SHARE).teleworkRate *
          (input.remote ?? REMOTE_SHARE).threeDaysPlusShare,
      ),
    },
  };
  return { priors, scales, households: rentToIncome.households };
}
