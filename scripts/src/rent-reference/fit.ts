import type { LayoutId } from "@tokyo/shared";

import { median } from "../lib/stats.js";

export interface RatioCell {
  readonly ward: string;
  readonly layout: LayoutId;
  readonly ratio: number;
}

export interface TwoWayFit {
  readonly wardFactor: ReadonlyMap<string, number>;
  /** Normalised so the geometric mean over layouts is 1: the level lives in the ward factors. */
  readonly layoutFactor: ReadonlyMap<LayoutId, number>;
}

export function fitTwoWay(cells: readonly RatioCell[], iterations = 50): TwoWayFit {
  const wards = [...new Set(cells.map((c) => c.ward))];
  const layouts = [...new Set(cells.map((c) => c.layout))];
  const logRatios = cells.map((c) => Math.log(c.ratio));
  const logWardFactor = new Map(wards.map((ward) => [ward, 0]));
  const logLayoutFactor = new Map(layouts.map((layout) => [layout, 0]));
  for (let round = 0; round < iterations; round++) {
    for (const ward of wards) {
      const residuals = cells.flatMap((c, i) =>
        c.ward === ward ? [logRatios[i]! - logLayoutFactor.get(c.layout)!] : [],
      );
      logWardFactor.set(ward, median(residuals));
    }
    for (const layout of layouts) {
      const residuals = cells.flatMap((c, i) =>
        c.layout === layout ? [logRatios[i]! - logWardFactor.get(c.ward)!] : [],
      );
      logLayoutFactor.set(layout, median(residuals));
    }
  }
  const shift = [...logLayoutFactor.values()].reduce((a, b) => a + b, 0) / logLayoutFactor.size;
  return {
    wardFactor: new Map([...logWardFactor].map(([ward, v]) => [ward, Math.exp(v + shift)])),
    layoutFactor: new Map([...logLayoutFactor].map(([layout, v]) => [layout, Math.exp(v - shift)])),
  };
}

export function wardFactorGiven(
  cells: readonly RatioCell[],
  layoutFactor: ReadonlyMap<LayoutId, number>,
  ward: string,
): number {
  return Math.exp(
    median(
      cells
        .filter((c) => c.ward === ward)
        .map((c) => Math.log(c.ratio / (layoutFactor.get(c.layout) ?? 1))),
    ),
  );
}
