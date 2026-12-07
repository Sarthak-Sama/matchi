// Builds data/last-trains.csv (committed; raw pages stay in data/raw/last-train) for `pnpm import:last-train`: the
// last weekday departure per station, line and direction, from the operators'
// own public timetables. No ODPT token is used.
//
//   pnpm fetch:last-train              # Toei, then JR East; caches everything in data/raw/last-train
//   pnpm fetch:last-train --toei-only
//   pnpm fetch:last-train --no-private  # skip the private railways
//
// Sources and coverage:
//   - Toei (4 subway lines, Arakawa tram, Nippori-Toneri Liner): the tokenless
//     public ODPT endpoint https://api-public.odpt.org/api/v4 (operator Toei only).
//     odpt:StationTimetable, calendar Weekday; the last departure is the latest time
//     (00:00 to 03:59 counts as after midnight). Every Toei station is covered.
//   - JR East: https://timetables.jreast.co.jp. list{StationCd}.html is a static page
//     per station that links one weekday timetable per line and direction. The station
//     codes are not published as a table, so the script reads list pages 1..MAX_JR_CODE
//     (about 2 requests a second, cached) to learn the names, then fetches the weekday
//     timetables of the stations whose name matches a station of ours that has a JR
//     East line (DATABASE_URL, read only). Shinkansen, limited express and airport
//     services are skipped: they are not what a commuter takes home.
//   - Keio, Odakyu, Seibu and Tokyu: fetch-last-train-private.ts (the operators' linked
//     NAVITIME / ekitan timetable pages and Tokyu's PDFs; see that file).
//   - Tokyo Metro, Tobu, Keisei, Keikyu and the small lines are NOT covered (reasons in
//     fetch-last-train-private.ts). The importer leaves those stations without a
//     last train; nothing is guessed.
//
// Output header: operator_ja,station_ja,line_ja,direction_ja,last_departure,source_url,fetched_on
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createPool } from "./lib/db.js";

const OUT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/raw/last-train",
);
const JR_DIR = path.join(OUT_DIR, "jr-east");
const ODPT = "https://api-public.odpt.org/api/v4";
const JR_ORIGIN = "https://timetables.jreast.co.jp";
const MAX_JR_CODE = 1800;
const REQUEST_GAP_MS = 500;
const USER_AGENT = "matchi-research/1.0 (public timetable pages, about 2 requests a second)";
export const CSV_HEADER =
  "operator_ja,station_ja,line_ja,direction_ja,last_departure,source_url,fetched_on";

/** JR services that are not a commuter's way home. */
const JR_SKIP_LINE = /新幹線|エクスプレス|特急|ライナー|サフィール|成田|SL|ホリデー|ホームライナー/;

// ---------- Pure parsing (tested) ----------

/** "HH:MM" as minutes after the start of the service day (00:00 to 03:59 is after midnight). */
export function serviceMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 27) return null;
  return (h < 4 ? h + 24 : h) * 60 + min;
}

export function formatServiceTime(minutes: number): string {
  const wrapped = minutes % (24 * 60);
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/** The latest of the given "HH:MM" times, or null when none parses. */
export function lastDeparture(times: readonly string[]): string | null {
  let best: number | null = null;
  for (const t of times) {
    const m = serviceMinutes(t);
    if (m !== null && (best === null || m > best)) best = m;
  }
  return best === null ? null : formatServiceTime(best);
}

export interface JrListLink {
  line: string;
  direction: string;
  href: string;
}

const stripTags = (s: string): string =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Station name (without 駅) from the h1 of a list page, or null for a page that is not a station. */
export function parseJrStationName(html: string): string | null {
  const m = /<h1>\s*([^<]+?)\s*<span>/.exec(html);
  return m?.[1] ? m[1].trim() : null;
}

/** Weekday timetable links of a list page: one per line and direction. */
export function parseJrListLinks(html: string): JrListLink[] {
  const links: JrListLink[] = [];
  let line = "";
  for (const row of html.split(/<tr[\s>]/).slice(1)) {
    const th = /<th[^>]*>([\s\S]*?)<\/th>/.exec(row);
    if (th?.[1]) line = stripTags(th[1]);
    const td = /<td>([\s\S]*?)<\/td>/.exec(row);
    const weekday = /<td class="weekday"><a href="([^"]*\/timetable\/tt\d+\/\d+\.html)"/.exec(row);
    if (!td?.[1] || !weekday?.[1] || line === "") continue;
    links.push({ line, direction: stripTags(td[1]), href: weekday[1] });
  }
  return links;
}

/** "HH:MM" of every train on a JR East station timetable page. */
export function parseJrTimetableTimes(html: string): string[] {
  const times: string[] = [];
  for (const row of html.split(/<tr id="time_/).slice(1)) {
    const hour = /^(\d+)">/.exec(row);
    if (!hour?.[1]) continue;
    for (const m of row.matchAll(/<span class="minute">(\d{2})<\/span>/g)) {
      times.push(`${hour[1].padStart(2, "0")}:${m[1]}`);
    }
  }
  return times;
}

interface OdptTitle {
  ja?: string;
}
interface OdptStationTimetable {
  "odpt:railway": string;
  "odpt:station": string;
  "odpt:calendar": string;
  "odpt:railDirection": string;
  "odpt:stationTimetableObject": { "odpt:departureTime": string }[];
}
interface OdptNamed {
  "owl:sameAs": string;
  "dc:title"?: string;
  "odpt:stationTitle"?: OdptTitle;
  "odpt:railwayTitle"?: OdptTitle;
  "odpt:railDirectionTitle"?: OdptTitle;
}

export interface LastTrainRow {
  operatorJa: string;
  stationJa: string;
  lineJa: string;
  directionJa: string;
  lastDeparture: string;
  sourceUrl: string;
}

/** Toei weekday last departures from the ODPT public data. */
export function toeiRows(
  timetables: readonly OdptStationTimetable[],
  stations: readonly OdptNamed[],
  railways: readonly OdptNamed[],
  directions: readonly OdptNamed[],
): LastTrainRow[] {
  const title = (list: readonly OdptNamed[], pick: (x: OdptNamed) => OdptTitle | undefined) =>
    new Map(list.map((x) => [x["owl:sameAs"], pick(x)?.ja ?? ""] as const));
  const stationName = title(stations, (x) => x["odpt:stationTitle"]);
  const lineName = title(railways, (x) => x["odpt:railwayTitle"]);
  const directionName = title(directions, (x) => x["odpt:railDirectionTitle"]);
  const rows: LastTrainRow[] = [];
  for (const t of timetables) {
    if (t["odpt:calendar"] !== "odpt.Calendar:Weekday") continue;
    const last = lastDeparture(
      t["odpt:stationTimetableObject"].map((o) => o["odpt:departureTime"]),
    );
    const station = stationName.get(t["odpt:station"]);
    if (last === null || !station) continue;
    rows.push({
      operatorJa: "東京都",
      stationJa: station,
      lineJa: lineName.get(t["odpt:railway"]) ?? "",
      directionJa:
        directionName.get(t["odpt:railDirection"]) ??
        t["odpt:railDirection"].split(":").pop() ??
        "",
      lastDeparture: last,
      sourceUrl: `${ODPT}/odpt:StationTimetable?odpt:station=${t["odpt:station"]}`,
    });
  }
  return rows;
}

const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export function toCsv(rows: readonly LastTrainRow[], fetchedOn: string): string {
  const lines = rows.map((r) =>
    [r.operatorJa, r.stationJa, r.lineJa, r.directionJa, r.lastDeparture, r.sourceUrl, fetchedOn]
      .map(csvCell)
      .join(","),
  );
  return `${CSV_HEADER}\n${lines.join("\n")}\n`;
}

// ---------- Network (not tested) ----------

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url: string): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    await sleep(REQUEST_GAP_MS * attempt * attempt);
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (res.status === 404) return null;
    if (res.ok) return res.text();
    if (res.status < 500 || attempt === 4) throw new Error(`${url}: HTTP ${String(res.status)}`);
  }
}

async function cachedJson<T>(file: string, url: string): Promise<T> {
  if (existsSync(file)) return JSON.parse(await readFile(file, "utf8")) as T;
  const text = await get(url);
  if (text === null) throw new Error(`${url}: not found`);
  await writeFile(file, text);
  return JSON.parse(text) as T;
}

async function fetchToei(): Promise<LastTrainRow[]> {
  const op = "odpt:operator=odpt.Operator:Toei";
  const [timetables, stations, railways, directions] = await Promise.all([
    cachedJson<OdptStationTimetable[]>(
      path.join(OUT_DIR, "toei-station-timetables.json"),
      `${ODPT}/odpt:StationTimetable?${op}`,
    ),
    cachedJson<OdptNamed[]>(path.join(OUT_DIR, "toei-Station.json"), `${ODPT}/odpt:Station?${op}`),
    cachedJson<OdptNamed[]>(path.join(OUT_DIR, "toei-Railway.json"), `${ODPT}/odpt:Railway?${op}`),
    cachedJson<OdptNamed[]>(
      path.join(OUT_DIR, "toei-RailDirection.json"),
      `${ODPT}/odpt:RailDirection?${op}`,
    ),
  ]);
  return toeiRows(timetables, stations, railways, directions);
}

/** Stations of ours that have a JR East line, by Japanese name. */
async function jrStationNames(): Promise<Set<string>> {
  const pool = createPool();
  try {
    const { rows } = await pool.query<{ name_ja: string }>(
      `SELECT DISTINCT sg.name_ja FROM station_groups sg
       JOIN station_line_members m ON m.station_group_id = sg.station_group_id
       JOIN rail_lines rl ON rl.rail_line_id = m.rail_line_id
       WHERE rl.operator = '東日本旅客鉄道'`,
    );
    return new Set(rows.map((r) => r.name_ja));
  } finally {
    await pool.end();
  }
}

/** Every station group name of ours: the private railway fetchers read only these stations. */
async function allStationNames(): Promise<Set<string>> {
  const pool = createPool();
  try {
    const { rows } = await pool.query<{ name_ja: string }>("SELECT name_ja FROM station_groups");
    return new Set(rows.map((r) => r.name_ja));
  } finally {
    await pool.end();
  }
}

async function jrStationIndex(): Promise<Map<string, number[]>> {
  const indexFile = path.join(JR_DIR, "station-index.json");
  const index: Record<string, string> = existsSync(indexFile)
    ? (JSON.parse(await readFile(indexFile, "utf8")) as Record<string, string>)
    : {};
  let fetched = 0;
  for (let code = 1; code <= MAX_JR_CODE; code++) {
    if (String(code) in index) continue;
    const listFile = path.join(JR_DIR, `list${String(code).padStart(4, "0")}.html`);
    let html: string | null;
    if (existsSync(listFile)) html = await readFile(listFile, "utf8");
    else {
      html = await get(`${JR_ORIGIN}/timetable/list${String(code).padStart(4, "0")}.html`);
      if (html !== null) await writeFile(listFile, html);
    }
    index[String(code)] = html === null ? "" : (parseJrStationName(html) ?? "");
    if (++fetched % 100 === 0) {
      await writeFile(indexFile, JSON.stringify(index));
      console.log(
        `fetch:last-train — JR East station pages read: ${String(code)}/${String(MAX_JR_CODE)}`,
      );
    }
  }
  await writeFile(indexFile, JSON.stringify(index));
  const byName = new Map<string, number[]>();
  for (const [code, name] of Object.entries(index)) {
    if (name === "") continue;
    byName.set(name, [...(byName.get(name) ?? []), Number(code)]);
  }
  return byName;
}

async function fetchJrEast(): Promise<LastTrainRow[]> {
  await mkdir(JR_DIR, { recursive: true });
  const wanted = await jrStationNames();
  const byName = await jrStationIndex();
  const rows: LastTrainRow[] = [];
  let missing = 0;
  for (const name of [...wanted].sort()) {
    const codes = byName.get(name) ?? byName.get(name.replace(/駅$/, ""));
    if (!codes) {
      missing++;
      continue;
    }
    for (const code of codes) {
      const listFile = path.join(JR_DIR, `list${String(code).padStart(4, "0")}.html`);
      const list = await readFile(listFile, "utf8");
      for (const link of parseJrListLinks(list)) {
        if (JR_SKIP_LINE.test(link.line)) continue;
        const url = new URL(link.href, `${JR_ORIGIN}/timetable/`).toString();
        const cacheFile = path.join(JR_DIR, `tt-${url.split("/").pop()}.json`);
        let times: string[];
        if (existsSync(cacheFile))
          times = JSON.parse(await readFile(cacheFile, "utf8")) as string[];
        else {
          const html = await get(url);
          times = html === null ? [] : parseJrTimetableTimes(html);
          await writeFile(cacheFile, JSON.stringify(times));
        }
        const last = lastDeparture(times);
        if (last !== null) {
          rows.push({
            operatorJa: "東日本旅客鉄道",
            stationJa: name,
            lineJa: link.line,
            directionJa: link.direction,
            lastDeparture: last,
            sourceUrl: url,
          });
        }
      }
    }
  }
  console.log(
    `fetch:last-train — JR East: ${String(wanted.size - missing)} of ${String(wanted.size)} stations found, ${String(rows.length)} line directions`,
  );
  return rows;
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const rows = await fetchToei();
  console.log(`fetch:last-train — Toei: ${String(rows.length)} station line directions`);
  if (!process.argv.includes("--toei-only")) rows.push(...(await fetchJrEast()));
  if (!process.argv.includes("--toei-only") && !process.argv.includes("--no-private")) {
    // Dynamic import: that module imports this one for the shared parsing helpers.
    const { fetchPrivateRailways } = await import("./fetch-last-train-private.js");
    rows.push(...(await fetchPrivateRailways(await allStationNames())));
  }
  const fetchedOn = new Date().toISOString().slice(0, 10);
  await writeFile(path.resolve(OUT_DIR, "..", "..", "last-trains.csv"), toCsv(rows, fetchedOn));
  console.log(
    `fetch:last-train — wrote ${String(rows.length)} rows to data/last-trains.csv`,
  );
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
