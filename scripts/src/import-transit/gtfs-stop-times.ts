import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import { parseCsv } from "../lib/csv.js";
import { parseGtfsTime } from "./gtfs-time.js";

export interface StopTimeRow {
  readonly tripId: string;
  readonly stopId: string;
  readonly stopSequence: number;
  readonly arrivalMinutes: number;
  readonly departureMinutes: number;
}

const REQUIRED_COLUMNS = [
  "trip_id",
  "stop_id",
  "stop_sequence",
  "arrival_time",
  "departure_time",
] as const;

interface ColumnIndexes {
  readonly tripId: number;
  readonly stopId: number;
  readonly stopSequence: number;
  readonly arrivalTime: number;
  readonly departureTime: number;
}

function locateColumns(headerCells: readonly string[]): ColumnIndexes {
  const header = headerCells.map((cell) => cell.trim());
  const missing = REQUIRED_COLUMNS.filter((name) => header.indexOf(name) === -1);
  if (missing.length > 0) {
    throw new Error(`stop_times.txt: missing required column(s): ${missing.join(", ")}`);
  }
  return {
    tripId: header.indexOf("trip_id"),
    stopId: header.indexOf("stop_id"),
    stopSequence: header.indexOf("stop_sequence"),
    arrivalTime: header.indexOf("arrival_time"),
    departureTime: header.indexOf("departure_time"),
  };
}

function parseStopTimeRow(
  cells: readonly string[],
  tripId: string,
  columns: ColumnIndexes,
  lineNumber: number,
): StopTimeRow | null {
  const context = `stop_times.txt line ${String(lineNumber)}`;
  const stopId = cells[columns.stopId];
  const stopSequenceRaw = cells[columns.stopSequence];
  const arrivalTimeRaw = cells[columns.arrivalTime];
  const departureTimeRaw = cells[columns.departureTime];
  if (
    stopId === undefined ||
    stopSequenceRaw === undefined ||
    arrivalTimeRaw === undefined ||
    departureTimeRaw === undefined
  ) {
    throw new Error(`${context}: row has fewer cells than the header`);
  }

  const stopSequence = Number(stopSequenceRaw);
  if (!Number.isFinite(stopSequence)) {
    throw new Error(`${context}: stop_sequence "${stopSequenceRaw}" is not a number`);
  }

  const isPassThroughStop = arrivalTimeRaw.trim() === "" && departureTimeRaw.trim() === "";
  if (isPassThroughStop) return null;

  return {
    tripId,
    stopId,
    stopSequence,
    arrivalMinutes: parseGtfsTime(arrivalTimeRaw, `${context} arrival_time`),
    departureMinutes: parseGtfsTime(departureTimeRaw, `${context} departure_time`),
  };
}

export async function streamRelevantStopTimes(
  filePath: string,
  relevantTripIds: ReadonlySet<string>,
): Promise<Map<string, StopTimeRow[]>> {
  const byTrip = new Map<string, StopTimeRow[]>();

  const rl = createInterface({
    input: createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  let columns: ColumnIndexes | undefined;
  let lineNumber = 0;

  for await (const line of rl) {
    lineNumber++;
    if (line.trim() === "") continue;

    const cells = parseCsv(line)[0];
    if (cells === undefined) continue;

    if (columns === undefined) {
      columns = locateColumns(cells);
      continue;
    }

    const tripId = cells[columns.tripId];
    if (tripId === undefined || !relevantTripIds.has(tripId)) continue;

    const row = parseStopTimeRow(cells, tripId, columns, lineNumber);
    if (row === null) continue;

    const rows = byTrip.get(tripId);
    if (rows) {
      rows.push(row);
    } else {
      byTrip.set(tripId, [row]);
    }
  }

  for (const rows of byTrip.values()) {
    rows.sort((a, b) => a.stopSequence - b.stopSequence);
  }

  return byTrip;
}
