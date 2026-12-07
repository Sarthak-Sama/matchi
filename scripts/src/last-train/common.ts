import path from "node:path";

import { DATA_DIR } from "../data-catalog.js";
import { toCsv } from "../lib/csv.js";
import { cachedFile, fetchWithRetry, sleep } from "../lib/http.js";

export const RAW_LAST_TRAIN_DIR = path.join(DATA_DIR, "raw", "last-train");
export const LAST_TRAINS_CSV = path.join(DATA_DIR, "last-trains.csv");

const CSV_HEADER =
  "operator_ja,station_ja,line_ja,direction_ja,last_departure,source_url,fetched_on";
const USER_AGENT = "matchi-research/1.0 (public timetable pages)";
const MAX_ATTEMPTS = 4;

export interface LastTrainRow {
  operatorJa: string;
  stationJa: string;
  lineJa: string;
  directionJa: string;
  lastDeparture: string;
  sourceUrl: string;
}

/** "HH:MM" as minutes after the start of the service day (00:00 to 03:59 is after midnight). */
export function serviceDayMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > 27) return null;
  const afterMidnight = hour < 4;
  return (afterMidnight ? hour + 24 : hour) * 60 + minute;
}

export function formatServiceTime(minutes: number): string {
  const wrapped = minutes % (24 * 60);
  const hour = String(Math.floor(wrapped / 60)).padStart(2, "0");
  const minute = String(wrapped % 60).padStart(2, "0");
  return `${hour}:${minute}`;
}

/** The latest of the given "HH:MM" times, or null when none parses. */
export function lastDeparture(times: readonly string[]): string | null {
  let latest: number | null = null;
  for (const time of times) {
    const minutes = serviceDayMinutes(time);
    if (minutes !== null && (latest === null || minutes > latest)) latest = minutes;
  }
  return latest === null ? null : formatServiceTime(latest);
}

export function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseJson<T>(text: string, label: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new Error(`${label}: not valid JSON`, { cause: err });
  }
}

export function lastTrainCsv(rows: readonly LastTrainRow[], fetchedOn: string): string {
  return toCsv(
    CSV_HEADER,
    rows.map((row) => [
      row.operatorJa,
      row.stationJa,
      row.lineJa,
      row.directionJa,
      row.lastDeparture,
      row.sourceUrl,
      fetchedOn,
    ]),
  );
}

let lastRequestAt = 0;

/** The body of `url`, at least `gapMs` after the previous request. Null on 404. */
export async function politeGet(url: string, gapMs: number): Promise<Buffer | null> {
  const wait = lastRequestAt + gapMs - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    return await fetchWithRetry(url, { attempts: MAX_ATTEMPTS, gapMs, userAgent: USER_AGENT });
  } finally {
    lastRequestAt = Date.now();
  }
}

/** Text of `url`, cached at `file`, at least `gapMs` after the previous request. Null on 404. */
export async function cachedPage(file: string, url: string, gapMs: number): Promise<string | null> {
  const bytes = await cachedFile(file, () => politeGet(url, gapMs));
  return bytes === null ? null : bytes.toString("utf8");
}

/** Like cachedPage, but a 404 is an error. */
export async function requiredPage(file: string, url: string, gapMs: number): Promise<string> {
  const page = await cachedPage(file, url, gapMs);
  if (page === null) throw new Error(`${url}: not found`);
  return page;
}
