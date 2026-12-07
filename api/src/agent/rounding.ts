import { isFiniteNumber } from "@tokyo/shared";

/** Rent to the nearest 1,000 yen. */
export const roundRent = (yen: number): number => Math.round(yen / 1000) * 1000;

/** Other yen amounts (regret, risk, breakdown terms) to the nearest 100 yen. */
export const roundYen = (yen: number): number => Math.round(yen / 100) * 100;

export const roundMinutes = (minutes: number): number => Math.round(minutes);

export const roundHours = (hours: number): number => Math.round(hours * 10) / 10;

/** A probability in [0,1] as a whole percent. */
export const toPercent = (probability: number): number => Math.round(probability * 100);

export function finiteOrNull<T>(
  value: number | null | undefined,
  format: (n: number) => T,
): T | null {
  return isFiniteNumber(value) ? format(value) : null;
}
