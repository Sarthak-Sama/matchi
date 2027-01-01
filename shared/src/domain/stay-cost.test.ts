import { describe, expect, it } from "vitest";

import { UNKNOWN_FEES, type Fee, type FeeKey, type Fees } from "../contracts/fees.js";
import {
  emptyStayPrice,
  emptyUnknownCost,
  feePriorTable,
  feeRow,
  priceStay,
  stayCost,
  unknownCost,
  type StayTerms,
} from "./stay-cost.js";

const known = (yen: number): Fee => ({ state: "known", yen, from: "listing", at: "2026-12-01" });
const zero: Fee = { state: "zero", from: "listing", at: "2026-12-01" };
const unknown: Fee = { state: "unknown" };

const fees: Fees = {
  common: known(10_000),
  utilities: known(5_000),
  deposit: known(60_000),
  key_money: known(60_000),
  agency: known(66_000),
  guarantor: known(30_000),
  cleaning: known(33_000),
  contract: zero,
  renewal: known(60_000),
};
const terms: StayTerms = {
  rentYen: 60_000,
  rentTerms: [{ fromMonths: 12, toMonths: null, rentYen: 55_000, monthlyFeesYen: null }],
  months: 30,
  minMonths: null,
  termMonths: 24,
  homeType: "apartment",
  furnished: false,
  people: 1,
  sharedBy: 1,
};

const table = feePriorTable([]).ofKind.apartment;

function expected(row: Fees) {
  const values = feeRow(row);
  const price = priceStay(values, 0, terms, emptyStayPrice());
  const extra = unknownCost(values, 0, terms, price, table, emptyUnknownCost());
  return {
    cost: price.monthlyYen + price.sunkYen / terms.months + extra.monthlyMeanYen,
    cash: price.cashYen + extra.cashMeanYen,
    variance: extra.monthlyVariance,
    cashVariance: extra.cashVariance,
  };
}

describe("stayCost", () => {
  it("prices the stay the person asked for", () => {
    const stay = stayCost(fees, terms);
    // 55,000 + 10,000 + 5,000 a month at the price for a year or more.
    expect(stay.monthlyYen).toBe(70_000);
    // First month 70,000, deposit 60,000, upfront 156,000.
    expect(stay.cashKnownYen).toBe(286_000);
    // 156,000 + 33,000 cleaning + one renewal 60,000 + 130,000 furniture.
    expect(stay.sunkKnownYen).toBe(379_000);
    expect(stay.perMonthOverStayYen).toBe(Math.round(70_000 + 379_000 / 30));
    expect(stay.unknown).toEqual([]);
    expect(stayCost(fees, { ...terms, people: 2, sharedBy: 2 }).monthlyYen).toBe(35_000);
  });

  it("charges for leaving before the shortest stay", () => {
    const stay = stayCost(fees, { ...terms, months: 4, minMonths: 6 });
    expect(stay.monthlyYen).toBe(75_000);
    expect(stay.lines).toContainEqual(
      expect.objectContaining({ item: "early_exit", yen: 150_000 }),
    );
  });

  it("never treats an unknown fee as free", () => {
    for (const key of Object.keys(UNKNOWN_FEES) as FeeKey[]) {
      const free = expected({ ...fees, [key]: zero });
      const missing = expected({ ...fees, [key]: unknown });
      const isDeposit = key === "deposit";
      expect(stayCost({ ...fees, [key]: unknown }, terms).unknown).toEqual([key]);
      expect(stayCost({ ...fees, [key]: zero }, terms).unknown).toEqual([]);
      expect(isDeposit ? missing.cash : missing.cost).toBeGreaterThan(
        isDeposit ? free.cash : free.cost,
      );
      expect(isDeposit ? missing.cashVariance : missing.variance).toBeGreaterThan(0);
      expect(isDeposit ? free.cashVariance : free.variance).toBe(0);
    }
  });
});
