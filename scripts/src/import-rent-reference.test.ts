import { describe, expect, it } from "vitest";

import { fitMarketFactors } from "./import-rent-reference.js";
import type { RentReference } from "./import-rent-reference.js";

const ref = (
  wardCode: string,
  layout: RentReference["layout"],
  medianRentYen: number,
): RentReference => ({
  wardCode,
  layout,
  medianRentYen,
  sourceNote: "test",
  collectedOn: "2026-12-05",
});

describe("fitMarketFactors", () => {
  // The reference is rent without the management fee, like the per-sqm part; the fee is added on top by the engine.
  const modelled = () => ({ perSqmPart: 50_000, feeYen: 8_000 });

  it("is reference / per-sqm part, median over the ward's layouts, with the fee left out", () => {
    const factors = fitMarketFactors(
      [ref("13101", "1K", 80_000), ref("13101", "1LDK", 90_000), ref("13101", "2LDK", 100_000)],
      modelled,
      ["13101"],
    );
    expect(factors.get("13101")).toEqual({ factor: 1.8, refs: 3 });
  });

  it("clamps to 0.8 to 2.5 and gives wards without references the median of the fitted ones", () => {
    const factors = fitMarketFactors(
      [ref("13101", "1K", 200_000), ref("13102", "1K", 10_000), ref("13103", "1K", 75_000)],
      modelled,
      ["13101", "13102", "13103", "13104"],
    );
    expect(factors.get("13101")?.factor).toBe(2.5);
    expect(factors.get("13102")?.factor).toBe(0.8);
    expect(factors.get("13104")).toEqual({ factor: 1.5, refs: 0 });
  });
});
