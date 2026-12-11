import { FittedPriorsSchema, usableFittedPriors } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { derivePublicPriors, scalesFromRentToIncome, type EstatValue } from "./derive.js";

const h = (type: string, age: string, floor: string, n: number): EstatValue => ({
  "@cat01": "2",
  "@cat02": type,
  "@cat03": age,
  "@cat04": floor,
  $: String(n),
});
const ri = (income: string, rent: string, n: number): EstatValue => ({
  "@cat01": "3",
  "@cat02": "2",
  "@cat03": income,
  "@cat04": rent,
  $: String(n),
});

const housing = [
  h("011", "00", "1", 600),
  h("011", "01", "1", 300),
  h("012", "00", "1", 400),
  h("03", "00", "1", 100),
  h("031", "00", "1", 20),
  h("011", "00", "2", 50),
  h("012", "00", "2", 150),
  h("03", "00", "2", 400),
  h("05", "00", "2", 100),
  h("03", "00", "3", 100),
  h("05", "00", "3", 300),
  h("07", "00", "3", 300),
  h("02", "00", "3", 900),
];
const rentIncome = [ri("07", "15", 100)];

describe("public statistics prior", () => {
  const { priors } = derivePublicPriors({
    housing,
    rentIncome,
    remote: { teleworkRate: 0.5, threeDaysPlusShare: 0.5 },
  });

  it("maps renting households to archetype mixes that sum to 1 and follow the household types", () => {
    expect(FittedPriorsSchema.safeParse(priors).success).toBe(true);
    expect(usableFittedPriors(priors)?.source).toBe("public-statistics");
    const [student, young, couple, family, remote] = priors.mix.one_room;
    expect(student).toBeCloseTo(300 / 1080, 2);
    expect(family).toBeLessThanOrEqual(0.01);
    expect(remote).toBeCloseTo((0.25 * (700 + 80)) / 1080, 2);
    expect(young! + couple! + remote! + student! + family!).toBeCloseTo(1, 3);
    expect(priors.mix.large[3]).toBeGreaterThan(0.6);
  });

  it("turns the rent share of income into an affluence shift against the engine's one third", () => {
    expect(priors.scaleShift.affluence).toBeCloseTo(Math.log(1 / 3 / 0.21), 1);
    expect(scalesFromRentToIncome(1 / 3).affluence).toBe(0);
    expect(scalesFromRentToIncome(0.211, 1.2).affluence).toBeLessThan(
      scalesFromRentToIncome(0.211, 1).affluence,
    );
    expect(priors.scaleShift.appetite).toBe(0);
  });
});
