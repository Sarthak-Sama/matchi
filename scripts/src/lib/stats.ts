import { createRng } from "@tokyo/shared";

export interface Interval {
  low: number;
  high: number;
}

const BOOTSTRAP_RESAMPLES = 1000;
const Z_95 = 1.96;

export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new Error("median: cannot compute the median of an empty array");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] as number;
  }
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export const mean = (values: readonly number[]): number =>
  values.reduce((s, x) => s + x, 0) / values.length;

export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return NaN;
  const v = [...values].sort((a, b) => a - b);
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo]! + (v[hi]! - v[lo]!) * (pos - lo);
}

export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

export function bootstrapMeans(
  columns: readonly (readonly number[])[],
  seed: number,
  resamples = BOOTSTRAP_RESAMPLES,
): number[][] {
  const n = columns[0]?.length ?? 0;
  const rng = createRng(seed);
  return Array.from({ length: resamples }, () => {
    const sums = new Array<number>(columns.length).fill(0);
    for (let i = 0; i < n; i++) {
      const pick = rng.int(n);
      columns.forEach((column, c) => (sums[c] = sums[c]! + column[pick]!));
    }
    return sums.map((s) => s / n);
  });
}

export function interval95(values: readonly number[]): Interval {
  return { low: quantile(values, 0.025), high: quantile(values, 0.975) };
}

export function wilsonInterval(successes: number, trials: number): Interval {
  if (trials === 0) return { low: 0, high: 1 };
  const p = successes / trials;
  const z2 = Z_95 * Z_95;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const half =
    (Z_95 * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export function cohensKappa<T>(a: readonly T[], b: readonly T[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  const n = a.length;
  const observed = a.filter((x, i) => x === b[i]).length / n;
  const share = (xs: readonly T[], category: T): number =>
    xs.filter((x) => x === category).length / n;
  const chance = [...new Set([...a, ...b])].reduce((sum, c) => sum + share(a, c) * share(b, c), 0);
  return chance === 1 ? null : (observed - chance) / (1 - chance);
}
