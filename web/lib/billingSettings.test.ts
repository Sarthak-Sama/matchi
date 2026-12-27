import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { billingSettings } from "./billingSettings";
import { chargeDates, tokyoDay } from "./charges";

const READY = {
  ACCOUNTS_ENABLED: "1",
  BILLING_ENABLED: "1",
  HOMES_ENABLED: "1",
  PLAN_PRICE_YEN: "990",
  PLAN_REFUND_RULE_EN: "An invented rule.",
  PLAN_REFUND_RULE_JA: "架空の規定。",
  SELLER_NAME: "Invented Seller",
  SELLER_RESPONSIBLE_PERSON: "Invented Person",
  SELLER_ADDRESS: "Nowhere 1-2-3",
  SELLER_PHONE: "000-0000-0000",
  SELLER_EMAIL: "hello@example.com",
  PRIVACY_MODEL_PROVIDER: "Example AI, Nowhere",
  PRIVACY_DATABASE_PROVIDER: "Example DB, Nowhere",
};
const set = (settings: Record<string, string>): void => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
};
const missing = (): string[] | undefined => billingSettings()?.missing.map((one) => one.setting);

beforeEach(() => set(READY));
afterEach(() => vi.unstubAllEnvs());

it("sells only when every fact the owner must give is there", () => {
  expect(missing()).toEqual([]);
  const switches = ["ACCOUNTS_ENABLED", "BILLING_ENABLED"];
  for (const name of Object.keys(READY).filter((one) => !switches.includes(one))) {
    set({ ...READY, [name]: " " });
    expect(missing(), name).toEqual([name]);
  }
  for (const name of switches) {
    set({ ...READY, [name]: "0" });
    expect(billingSettings(), name).toBeNull();
  }
});

it("refuses a price or address it could misread", () => {
  for (const price of ["1,480", "14.80", "¥1480", "0", "-5", "1480円"]) {
    set({ PLAN_PRICE_YEN: price });
    expect(billingSettings()?.priceYen, price).toBeNull();
    expect(missing(), price).toEqual(["PLAN_PRICE_YEN"]);
  }
  set({ ...READY, SELLER_EMAIL: "to be decided" });
  expect(missing()).toEqual(["SELLER_EMAIL"]);
});

it("names the days Stripe will charge, by the calendar in Tokyo", () => {
  const days = (start: string) => chargeDates(new Date(start), 3).map((date) => tokyoDay(date));
  expect(days("2026-12-27T03:00:00Z")).toEqual([
    "27 December 2026",
    "27 January 2027",
    "27 February 2027",
  ]);
  expect(days("2027-01-31T03:00:00Z")).toEqual([
    "31 January 2027",
    "28 February 2027",
    "31 March 2027",
  ]);
  // Still the 30th in UTC.
  expect(days("2027-01-30T23:00:00Z")).toEqual([
    "31 January 2027",
    "1 March 2027",
    "31 March 2027",
  ]);
});
