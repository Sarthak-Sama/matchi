import { createRng, quantile } from "@tokyo/shared";

export interface Interval {
  low: number;
  high: number;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  return values.reduce((sum, x) => sum + x, 0) / values.length;
}

/** Nearest-rank percentile (p in 0..1) of a non-empty list. */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

const Z_95 = 1.96;

/** Wilson score interval for `successes` out of `trials`, 95%. Behaves at 0 and `trials`, unlike the normal approximation. */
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

/** Cohen's kappa for two raters over the same items: agreement beyond chance. Null when chance agreement is already 1. */
export function cohensKappa<T>(a: readonly T[], b: readonly T[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  const n = a.length;
  const observed = a.filter((x, i) => x === b[i]).length / n;
  const share = (xs: readonly T[], category: T): number =>
    xs.filter((x) => x === category).length / n;
  const categories = [...new Set([...a, ...b])];
  const chance = categories.reduce((sum, c) => sum + share(a, c) * share(b, c), 0);
  return chance === 1 ? null : (observed - chance) / (1 - chance);
}

const BOOTSTRAP_RESAMPLES = 1000;

/**
 * Bootstrap over people: each resample draws people with replacement and
 * returns the mean of every column over that draw. Columns stay paired, so a
 * difference of two columns gets a proper interval. Result: [resample][column].
 */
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
