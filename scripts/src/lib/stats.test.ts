import { describe, expect, it } from "vitest";

import { median } from "./stats.js";

describe("median", () => {
  it("computes the middle value for an odd-length array", () => {
    expect(median([6, 4, 5])).toBe(5);
  });

  it("averages the two middle values for an even-length array", () => {
    expect(median([2, 3])).toBe(2.5);
  });

  it("throws on an empty array", () => {
    expect(() => median([])).toThrow(/empty/);
  });
});
