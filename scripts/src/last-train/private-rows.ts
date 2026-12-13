import type { LastTrainRow } from "./common.js";
import { lastDeparture } from "./common.js";

export const GAP_MS = 1600;

export const pad2 = (s: string): string => s.padStart(2, "0");

export interface RowParts {
  operatorJa: string;
  stationJa: string;
  lineJa: string;
  directionJa: string;
  times: readonly string[];
  sourceUrl: string;
}

export function addRow(rows: LastTrainRow[], parts: RowParts): void {
  const { times, ...rest } = parts;
  const last = lastDeparture(times);
  if (last !== null) rows.push({ ...rest, lastDeparture: last });
}
