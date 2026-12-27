import { FEE_KEYS, type Fee, type FeeKey, type Fees, type RentTerm } from "../contracts/fees.js";
import type { FeePrior, HomeKind } from "../contracts/homes.js";
import type { StayCost, StayCostLine } from "../engine/contract/home.js";

// Flats are usually let for two years: https://kurashitokanri.jpm.jp/posts/rental-long-term-pros-cons-duration
const USUAL_STAY_MONTHS = 24;
const SHARE_HOUSE_STAY_MONTHS = 12;

// The one stay every home of a search is priced for when the person has not said how long.
export function assumedStayMonths(types: readonly HomeKind[]): number {
  const onlyShareHouses = types.length > 0 && types.every((type) => type === "share_house");
  return onlyShareHouses ? SHARE_HOUSE_STAY_MONTHS : USUAL_STAY_MONTHS;
}

export const DEFAULT_TERM_MONTHS = 24;
// Beds, a fridge, a washing machine and lights for a flat that has none. Our guess, not the listing's.
export const FURNITURE_PER_HOME_YEN = 90_000;
export const FURNITURE_PER_PERSON_YEN = 40_000;

export const FEE_COUNT = FEE_KEYS.length;
const COMMON = FEE_KEYS.indexOf("common");
const UTILITIES = FEE_KEYS.indexOf("utilities");
const DEPOSIT = FEE_KEYS.indexOf("deposit");
const CLEANING = FEE_KEYS.indexOf("cleaning");
const RENEWAL = FEE_KEYS.indexOf("renewal");
// Paid before the key is handed over and never returned.
const UPFRONT = (["key_money", "agency", "guarantor", "contract"] as const).map((key) =>
  FEE_KEYS.indexOf(key),
);

export interface StayTerms {
  rentYen: number;
  rentTerms: readonly RentTerm[];
  months: number;
  minMonths: number | null;
  termMonths: number | null;
  homeType: HomeKind;
  furnished: boolean | null;
  // How many people live there, and how many of them split every amount.
  people: number;
  sharedBy: number;
}

// Yen for the whole home; nothing here is divided between people yet.
export interface StayPrice {
  rentYen: number;
  commonYen: number;
  utilitiesYen: number;
  monthlyYen: number;
  cashYen: number;
  furnitureYen: number;
  earlyExitYen: number;
  renewals: number;
  sunkYen: number;
}

export interface UnknownCost {
  monthlyMeanYen: number;
  monthlyVariance: number;
  cashMeanYen: number;
  cashVariance: number;
}

export const emptyStayPrice = (): StayPrice => ({
  rentYen: 0,
  commonYen: 0,
  utilitiesYen: 0,
  monthlyYen: 0,
  cashYen: 0,
  furnitureYen: 0,
  earlyExitYen: 0,
  renewals: 0,
  sunkYen: 0,
});

export const emptyUnknownCost = (): UnknownCost => ({
  monthlyMeanYen: 0,
  monthlyVariance: 0,
  cashMeanYen: 0,
  cashVariance: 0,
});

// NaN is "unknown". It must never be read as zero.
export function feeYen(fee: Fee): number {
  switch (fee.state) {
    case "known":
      return fee.yen;
    case "zero":
      return 0;
    case "unknown":
      return NaN;
  }
}

export const feeRow = (fees: Fees): Float64Array =>
  Float64Array.from(FEE_KEYS, (key) => feeYen(fees[key]));

const known = (yen: number): number => (yen >= 0 ? yen : 0);

// The price agreed for this length of stay. The most specific term wins.
export function rentTermFor(terms: readonly RentTerm[], months: number): RentTerm | null {
  let best: RentTerm | null = null;
  for (const term of terms) {
    if (term.fromMonths > months || (term.toMonths !== null && term.toMonths < months)) continue;
    if (best === null || term.fromMonths > best.fromMonths) best = term;
  }
  return best;
}

export function priceStay(
  fees: ArrayLike<number>,
  offset: number,
  terms: StayTerms,
  out: StayPrice,
): StayPrice {
  const { months } = terms;
  const term = terms.rentTerms.length > 0 ? rentTermFor(terms.rentTerms, months) : null;
  const unfurnishedFlat = terms.homeType !== "share_house" && terms.furnished !== true;
  let upfront = 0;
  for (const fee of UPFRONT) upfront += known(fees[offset + fee]!);
  out.rentYen = term?.rentYen ?? terms.rentYen;
  // A term's own monthly fees cover the common fee and the utilities. NaN is not stated.
  const together = term?.monthlyFeesYen ?? null;
  out.commonYen = together ?? fees[offset + COMMON]!;
  out.utilitiesYen = together === null ? fees[offset + UTILITIES]! : 0;
  out.monthlyYen = out.rentYen + known(out.commonYen) + known(out.utilitiesYen);
  out.cashYen = out.monthlyYen + known(fees[offset + DEPOSIT]!) + upfront;
  out.furnitureYen = unfurnishedFlat
    ? FURNITURE_PER_HOME_YEN + FURNITURE_PER_PERSON_YEN * terms.people
    : 0;
  out.earlyExitYen = out.monthlyYen * Math.max(0, (terms.minMonths ?? 0) - months);
  out.renewals = Math.floor((months - 1) / (terms.termMonths ?? DEFAULT_TERM_MONTHS));
  out.sunkYen =
    upfront +
    known(fees[offset + CLEANING]!) +
    known(fees[offset + RENEWAL]!) * out.renewals +
    out.furnitureYen +
    out.earlyExitYen;
  return out;
}

const PRIOR_WIDTH = 4;

type Guess = [pZero: number, medianYen: number, medianRentMonths: number, sigma: number];
const yen = (pZero: number, median: number, sigma = 0.4): Guess => [pZero, median, NaN, sigma];
const rent = (pZero: number, months: number, sigma = 0.3): Guess => [pZero, NaN, months, sigma];

// Used only where public.fee_priors has no row, so that an unknown fee is never free.
const FALLBACK: Readonly<Record<"share_house" | "flat", Readonly<Record<FeeKey, Guess>>>> = {
  share_house: {
    common: yen(0.05, 12_000),
    utilities: yen(0.85, 11_000),
    deposit: yen(0.4, 30_000),
    key_money: yen(0.95, 30_000),
    agency: yen(0.9, 30_000),
    guarantor: yen(0.7, 20_000),
    cleaning: yen(0.4, 20_000),
    contract: yen(0.3, 20_000),
    renewal: yen(0.5, 10_000),
  },
  flat: {
    common: yen(0.3, 6_000, 0.5),
    utilities: yen(0.02, 10_000, 0.3),
    deposit: rent(0.4, 1),
    key_money: rent(0.5, 1),
    agency: rent(0.15, 1, 0.2),
    guarantor: rent(0.15, 0.5),
    cleaning: yen(0.3, 35_000),
    contract: yen(0.3, 20_000),
    renewal: rent(0.3, 1, 0.2),
  },
};

type KindTables = Readonly<Record<HomeKind, Float64Array>>;
export interface FeePriorTable {
  ofKind: KindTables;
  // Sites whose own fees say more than their kind's.
  ofSite: ReadonlyMap<string, KindTables>;
}

function priorsOf(homeType: HomeKind, priors: readonly FeePrior[]): Float64Array {
  const table = new Float64Array(FEE_COUNT * PRIOR_WIDTH);
  const fallback = FALLBACK[homeType === "share_house" ? "share_house" : "flat"];
  FEE_KEYS.forEach((fee, f) => {
    const stated = priors.find((prior) => prior.homeType === homeType && prior.fee === fee);
    const usable = stated && (stated.medianYen !== null || stated.medianRentMonths !== null);
    const row = usable
      ? [stated.pZero, stated.medianYen ?? NaN, stated.medianRentMonths ?? NaN, stated.sigma]
      : fallback[fee];
    table.set(row, f * PRIOR_WIDTH);
  });
  return table;
}

const byKind = (priors: readonly FeePrior[]): KindTables => ({
  share_house: priorsOf("share_house", priors),
  apartment: priorsOf("apartment", priors),
  house: priorsOf("house", priors),
});

export function feePriorTable(priors: readonly FeePrior[]): FeePriorTable {
  const general = priors.filter((prior) => !prior.sourceId);
  const sites = new Set(priors.flatMap(({ sourceId }) => sourceId || []));
  return {
    ofKind: byKind(general),
    ofSite: new Map(
      // A site's own come first, so they are the ones found.
      [...sites].map((site) => [
        site,
        byKind([...priors.filter(({ sourceId }) => sourceId === site), ...general]),
      ]),
    ),
  };
}

export const feePriorsFor = (
  { ofKind, ofSite }: FeePriorTable,
  homeType: HomeKind,
  sourceId: string | undefined,
): Float64Array => ((sourceId !== undefined && ofSite.get(sourceId)) || ofKind)[homeType];

function medianFee(table: Float64Array, fee: number, rentYen: number): number {
  const stated = table[fee * PRIOR_WIDTH + 1]!;
  return Number.isNaN(stated) ? table[fee * PRIOR_WIDTH + 2]! * rentYen : stated;
}

const feeOf = (fees: ArrayLike<number>, offset: number, fee: number, price: StayPrice): number => {
  if (fee === COMMON) return price.commonYen;
  return fee === UTILITIES ? price.utilitiesYen : fees[offset + fee]!;
};

// How likely an unstated fee is no more than `limit`. `median` and `sigma` describe it when it is charged.
export function pFeeWithin(
  table: Float64Array,
  fee: FeeKey,
  rentYen: number,
  limit: number,
  normalCdf: (x: number) => number,
): number {
  if (limit < 0) return 0;
  const f = FEE_KEYS.indexOf(fee);
  const pZero = table[f * PRIOR_WIDTH]!;
  if (limit === 0) return pZero;
  const z = Math.log(limit / medianFee(table, f, rentYen)) / table[f * PRIOR_WIDTH + 3]!;
  return pZero + (1 - pZero) * normalCdf(z);
}

// Eight equally likely values of a standard normal.
const EIGHTHS = [-1.534, -0.887, -0.489, -0.157, 0.157, 0.489, 0.887, 1.534] as const;

// The same for two unstated fees together.
export function pFeesWithin(
  table: Float64Array,
  [first, second]: readonly [FeeKey, FeeKey],
  rentYen: number,
  limit: number,
  normalCdf: (x: number) => number,
): number {
  const f = FEE_KEYS.indexOf(first);
  const pZero = table[f * PRIOR_WIDTH]!;
  const median = medianFee(table, f, rentYen);
  let charged = 0;
  for (const z of EIGHTHS) {
    const left = limit - median * Math.exp(z * table[f * PRIOR_WIDTH + 3]!);
    charged += pFeeWithin(table, second, rentYen, left, normalCdf) / EIGHTHS.length;
  }
  return pZero * pFeeWithin(table, second, rentYen, limit, normalCdf) + (1 - pZero) * charged;
}

// What the unstated fees add: a mean and a variance, spread over the stay like the stated ones.
export function unknownCost(
  fees: ArrayLike<number>,
  offset: number,
  terms: StayTerms,
  price: StayPrice,
  table: Float64Array,
  out: UnknownCost,
): UnknownCost {
  out.monthlyMeanYen = 0;
  out.monthlyVariance = 0;
  out.cashMeanYen = 0;
  out.cashVariance = 0;
  for (let f = 0; f < FEE_COUNT; f++) {
    if (!Number.isNaN(feeOf(fees, offset, f, price))) continue;
    const charged = 1 - table[f * PRIOR_WIDTH]!;
    const sigma = table[f * PRIOR_WIDTH + 3]!;
    const median = medianFee(table, f, price.rentYen);
    const spread = Math.exp(sigma * sigma);
    const mean = charged * median * Math.sqrt(spread);
    const variance = charged * median * median * spread * spread - mean * mean;
    const share = monthlyShare(f, terms.months, price.renewals);
    out.monthlyMeanYen += mean * share;
    out.monthlyVariance += variance * share * share;
    const dueAtMoveIn = f !== CLEANING && f !== RENEWAL && f !== UTILITIES;
    if (dueAtMoveIn) {
      out.cashMeanYen += mean;
      out.cashVariance += variance;
    }
  }
  return out;
}

function monthlyShare(fee: number, months: number, renewals: number): number {
  if (fee === COMMON || fee === UTILITIES) return 1;
  // A deposit comes back: it strains the move-in cash and costs nothing.
  if (fee === DEPOSIT) return 0;
  return (fee === RENEWAL ? renewals : 1) / months;
}

export interface FeeSummary {
  monthlyKnownYen: number;
  sunkKnownYen: number;
  cashKnownYen: number;
  renewalYen: number;
  unknown: FeeKey[];
}

// The stated fees alone, without the rent, for one home.
export function feeSummary(fees: Fees): FeeSummary {
  const row = feeRow(fees);
  const upfront = UPFRONT.reduce((sum, fee) => sum + known(row[fee]!), 0);
  return {
    monthlyKnownYen: known(row[COMMON]!) + known(row[UTILITIES]!),
    sunkKnownYen: upfront + known(row[CLEANING]!),
    cashKnownYen: upfront + known(row[DEPOSIT]!),
    renewalYen: known(row[RENEWAL]!),
    unknown: FEE_KEYS.filter((_, f) => Number.isNaN(row[f]!)),
  };
}

const LINE_WHEN: Readonly<Record<FeeKey, StayCostLine["when"]>> = {
  common: "monthly",
  utilities: "monthly",
  deposit: "move_in",
  key_money: "move_in",
  agency: "move_in",
  guarantor: "move_in",
  cleaning: "move_out",
  contract: "move_in",
  renewal: "later",
};

function stayLines(row: ArrayLike<number>, price: StayPrice): StayCostLine[] {
  const lines: StayCostLine[] = [];
  const add = (
    item: StayCostLine["item"],
    amount: number,
    when: StayCostLine["when"],
    estimated = false,
  ): void => {
    if (amount > 0) {
      lines.push({ item, yen: amount, when, comesBack: item === "deposit", estimated });
    }
  };
  add("rent", price.rentYen, "monthly");
  FEE_KEYS.forEach((fee, f) => {
    const stated = feeOf(row, 0, f, price);
    add(fee, f === RENEWAL ? stated * price.renewals : stated, LINE_WHEN[fee]);
  });
  add("furniture", price.furnitureYen, "move_in", true);
  add("early_exit", price.earlyExitYen, "move_out");
  return lines;
}

// Everything a stay of this length costs, per payer. Cash is the first month, the deposit and the
// upfront fees; furniture is our estimate, so it counts as a cost but not as cash the lease asks for.
export const stayCost = (fees: Fees, terms: StayTerms, monthsAssumed = false): StayCost =>
  stayCostOfRow(feeRow(fees), terms, monthsAssumed);

// The same for one row of fees, where NaN is unknown.
export function stayCostOfRow(
  row: ArrayLike<number>,
  terms: StayTerms,
  monthsAssumed: boolean,
): StayCost {
  const price = priceStay(row, 0, terms, emptyStayPrice());
  const each = (amount: number): number => Math.round(amount / terms.sharedBy);
  return {
    months: terms.months,
    monthsAssumed,
    sharedBy: terms.sharedBy,
    monthlyYen: each(price.monthlyYen),
    cashKnownYen: each(price.cashYen),
    sunkKnownYen: each(price.sunkYen),
    perMonthOverStayYen: each(price.monthlyYen + price.sunkYen / terms.months),
    unknown: FEE_KEYS.filter((_, f) => Number.isNaN(feeOf(row, 0, f, price))),
    lines: stayLines(row, price).map((line) => ({ ...line, yen: each(line.yen) })),
  };
}
