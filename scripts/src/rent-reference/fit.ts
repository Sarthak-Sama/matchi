// Pure fitting helpers for the rent calibration: a ward level factor f_w and a
// per-layout factor k_l such that  reference(w, l) ~ f_w * k_l * base(w, l),
// where base(w, l) = survey rent per m2 * median land multiplier * layout area.
// Fitted in log space by alternating medians (robust to one odd ward or layout).
import type { LayoutId } from "@tokyo/shared";

export interface RatioCell {
  readonly ward: string;
  readonly layout: LayoutId;
  /** reference asking rent / base(w, l), no size or market factor applied. */
  readonly ratio: number;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface TwoWayFit {
  readonly wardFactor: ReadonlyMap<string, number>;
  /** Normalised so the geometric mean over layouts is 1: the level lives in the ward factors. */
  readonly layoutFactor: ReadonlyMap<LayoutId, number>;
}

/** ln ratio = ln f_w + ln k_l, by alternating medians; k normalised to geometric mean 1. */
export function fitTwoWay(cells: readonly RatioCell[], iterations = 50): TwoWayFit {
  const wards = [...new Set(cells.map((c) => c.ward))];
  const layouts = [...new Set(cells.map((c) => c.layout))];
  const y = cells.map((c) => Math.log(c.ratio));
  const lw = new Map(wards.map((w) => [w, 0]));
  const lk = new Map(layouts.map((l) => [l, 0]));
  for (let it = 0; it < iterations; it++) {
    for (const w of wards) {
      const r = cells.flatMap((c, i) => (c.ward === w ? [y[i]! - lk.get(c.layout)!] : []));
      lw.set(w, median(r));
    }
    for (const l of layouts) {
      const r = cells.flatMap((c, i) => (c.layout === l ? [y[i]! - lw.get(c.ward)!] : []));
      lk.set(l, median(r));
    }
  }
  const shift = [...lk.values()].reduce((a, b) => a + b, 0) / lk.size;
  return {
    wardFactor: new Map([...lw].map(([w, v]) => [w, Math.exp(v + shift)])),
    layoutFactor: new Map([...lk].map(([l, v]) => [l, Math.exp(v - shift)])),
  };
}

/** Ward factor given fixed layout factors: median over the ward's layouts of ratio / k. */
export function wardFactorGiven(
  cells: readonly RatioCell[],
  layoutFactor: ReadonlyMap<LayoutId, number>,
  ward: string,
): number {
  return Math.exp(
    median(cells.filter((c) => c.ward === ward).map((c) => Math.log(c.ratio / (layoutFactor.get(c.layout) ?? 1)))),
  );
}
