import { createRng } from "@tokyo/shared";
import type { Rng } from "@tokyo/shared";

export interface Random extends Rng {
  chance(p: number): boolean;
  between(low: number, high: number): number;
  pick<T>(items: readonly T[]): T;
  weighted<T>(items: readonly (readonly [T, number])[]): T;
}

export function createRandom(seed: number): Random {
  const rng = createRng(seed);
  const pick = <T>(items: readonly T[]): T => items[rng.int(items.length)]!;
  return {
    ...rng,
    chance: (p) => rng.next() < p,
    between: (low, high) => low + rng.next() * (high - low),
    pick,
    weighted: <T>(items: readonly (readonly [T, number])[]): T => {
      let left = rng.next() * items.reduce((sum, [, weight]) => sum + weight, 0);
      for (const [item, weight] of items) {
        left -= weight;
        if (left < 0) return item;
      }
      return items[items.length - 1]![0];
    },
  };
}

export const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

export const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));
