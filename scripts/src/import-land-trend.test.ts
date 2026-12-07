import { describe, expect, it } from "vitest";

import { changeOverYears, localityTrend, medianOf, pointChanges } from "./import-land-trend.js";
import type { Candidate } from "./import-land-trend.js";

// Prices for 1995 … 2026 (32 entries) rising 10 a year from 100.
const rising = Array.from({ length: 32 }, (_, i) => 100 + i * 10);

describe("point changes", () => {
  it("computes the 1, 5 and 10 year change from the last entry", () => {
    expect(changeOverYears(rising, 5)).toBeCloseTo(((410 - 360) / 360) * 100, 5);
    expect(pointChanges(rising).change1y).toBeCloseTo(((410 - 400) / 400) * 100, 5);
  });

  it("skips a span whose start year was not surveyed (0), but keeps the others", () => {
    const prices = [...rising];
    prices[prices.length - 6] = 0;
    const c = pointChanges(prices);
    expect(c.change5y).toBeNull();
    expect(c.change1y).not.toBeNull();
    expect(c.change10y).not.toBeNull();
  });
});

const at = (change5y: number | null, distanceM: number, inside = false): Candidate => ({
  inside,
  distanceM,
  change1y: null,
  change5y,
  change10y: null,
});

describe("locality trend", () => {
  it("takes the median of the points inside when there are two or more", () => {
    const t = localityTrend([at(10, 0, true), at(30, 0, true), at(20, 0, true), at(99, 200)]);
    expect(t).toMatchObject({ change5y: 20, pointCount: 3, farthestPointM: 0 });
  });

  it("falls back to the nearest three within 1.5 km when fewer than two are inside", () => {
    const t = localityTrend([at(10, 0, true), at(20, 300), at(30, 600), at(90, 900), at(50, 1600)]);
    expect(t).toMatchObject({ change5y: 20, pointCount: 3, farthestPointM: 600 });
  });

  it("gives no trend when nothing is in range or no point has a change", () => {
    expect(localityTrend([at(10, 1600)])).toBeNull();
    expect(localityTrend([at(null, 0, true), at(null, 0, true)])).toBeNull();
    expect(medianOf([])).toBeNull();
  });
});
