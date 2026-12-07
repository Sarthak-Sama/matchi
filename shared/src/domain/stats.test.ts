import { describe, expect, it } from "vitest";

import { median, quantile } from "./stats.js";

describe("quantile and median", () => {
  it("interpolates linearly between the sorted values", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(quantile([0, 10], 0.9)).toBeCloseTo(9);
  });

  it("ignores non-finite values and is NaN when none remain", () => {
    expect(median([1, NaN, 3, Infinity])).toBe(2);
    expect(median([])).toBeNaN();
  });
});
