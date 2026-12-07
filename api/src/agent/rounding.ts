import { isFiniteNumber } from "@tokyo/shared";

export const roundRent = (yen: number): number => Math.round(yen / 1000) * 1000;

export const roundYen = (yen: number): number => Math.round(yen / 100) * 100;

export const roundMinutes = (minutes: number): number => Math.round(minutes);

export const roundHours = (hours: number): number => Math.round(hours * 10) / 10;

export const toPercent = (probability: number): number => Math.round(probability * 100);

export function finiteOrNull<T>(
  value: number | null | undefined,
  format: (n: number) => T,
): T | null {
  return isFiniteNumber(value) ? format(value) : null;
}
