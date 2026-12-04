// Pass-rate statistics for repeated persona runs.

const Z_95 = 1.96;

export interface Interval {
  low: number;
  high: number;
}

/** Wilson score interval for `successes` out of `trials`, 95%. Behaves at 0 and `trials`, unlike the normal approximation. */
export function wilsonInterval(successes: number, trials: number): Interval {
  if (trials === 0) return { low: 0, high: 1 };
  const p = successes / trials;
  const z2 = Z_95 * Z_95;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const half = (Z_95 * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Nearest-rank percentile (p in 0..1) of a non-empty list. */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

export const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/** Cohen's kappa for two raters over the same items: agreement beyond chance. Null when chance agreement is already 1. */
export function cohensKappa<T>(a: readonly T[], b: readonly T[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  const n = a.length;
  const observed = a.filter((x, i) => x === b[i]).length / n;
  const share = (xs: readonly T[], category: T): number => xs.filter((x) => x === category).length / n;
  const chance = [...new Set([...a, ...b])].reduce((sum, c) => sum + share(a, c) * share(b, c), 0);
  return chance === 1 ? null : (observed - chance) / (1 - chance);
}
