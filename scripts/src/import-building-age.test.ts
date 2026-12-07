import { describe, expect, it } from "vitest";

import { PERIODS, summariseBuildingAge } from "./import-building-age.js";

describe("building age", () => {
  it("gives shares and an interpolated median year", () => {
    const counts = [100, 100, 100, 100, 300, 200, 100];
    expect(counts).toHaveLength(PERIODS.length);
    const row = summariseBuildingAge("13101", 1200, counts);
    expect(row.shareBefore1981).toBeCloseTo(0.2, 6);
    expect(row.shareSince2001).toBeCloseTo(0.6, 6);
    // Known total 1000, half 500: 400 below 2001, so 100 of 300 into the 2001-2010 period: 2001 + 10 / 3.
    expect(row.medianYearBuilt).toBeCloseTo(2004.3, 1);
  });
});
