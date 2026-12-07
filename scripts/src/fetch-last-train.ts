// Builds data/last-trains.csv for `pnpm import:last-train`: the last weekday departure per
// station, line and direction. Toei comes from the ODPT public endpoint, which needs no token.
// Shinkansen, limited-express and airport lines are skipped: not a commuter's way home.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Pool } from "pg";

import { fetchPrivateRailways } from "./fetch-last-train-private.js";
import {
  cachedPage,
  lastDeparture,
  lastTrainCsv,
  LAST_TRAINS_CSV,
  parseJson,
  politeGet,
  RAW_LAST_TRAIN_DIR,
  requiredPage,
  stripTags,
  type LastTrainRow,
} from "./last-train/common.js";
import { runIfMain } from "./lib/cli.js";
import { withPool } from "./lib/db.js";
import { cachedJson } from "./lib/http.js";

const JR_DIR = path.join(RAW_LAST_TRAIN_DIR, "jr-east");
const ODPT = "https://api-public.odpt.org/api/v4";
const JR_ORIGIN = "https://timetables.jreast.co.jp";
const MAX_JR_CODE = 1800;
const REQUEST_GAP_MS = 500;
const JR_OPERATOR = "東日本旅客鉄道";

const JR_SKIP_LINE = /新幹線|エクスプレス|特急|ライナー|サフィール|成田|SL|ホリデー|ホームライナー/;

export interface JrListLink {
  line: string;
  direction: string;
  href: string;
}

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

async function odptList<T>(name: string, resource: string): Promise<T[]> {
  const file = path.join(RAW_LAST_TRAIN_DIR, name);
  const url = `${ODPT}/${resource}?odpt:operator=odpt.Operator:Toei`;
  return parseJson<T[]>(await requiredPage(file, url, REQUEST_GAP_MS), url);
}

async function fetchToei(): Promise<LastTrainRow[]> {
  const [timetables, stations, railways, directions] = await Promise.all([
    odptList<OdptStationTimetable>("toei-station-timetables.json", "odpt:StationTimetable"),
    odptList<OdptNamed>("toei-Station.json", "odpt:Station"),
    odptList<OdptNamed>("toei-Railway.json", "odpt:Railway"),
    odptList<OdptNamed>("toei-RailDirection.json", "odpt:RailDirection"),
  ]);
  return toeiRows(timetables, stations, railways, directions);
}

interface StationNames {
  all: Set<string>;
  jrEast: Set<string>;
}

async function loadStationNames(pool: Pool): Promise<StationNames> {
  const { rows } = await pool.query<{ name_ja: string; is_jr_east: boolean }>(
    `SELECT sg.name_ja, COALESCE(bool_or(rl.operator = $1), false) AS is_jr_east
     FROM station_groups sg
     LEFT JOIN station_line_members m ON m.station_group_id = sg.station_group_id
     LEFT JOIN rail_lines rl ON rl.rail_line_id = m.rail_line_id
     GROUP BY sg.name_ja`,
    [JR_OPERATOR],
  );
  return {
    all: new Set(rows.map((row) => row.name_ja)),
    jrEast: new Set(rows.filter((row) => row.is_jr_east).map((row) => row.name_ja)),
  };
}

function jrListPage(code: number): Promise<string | null> {
  const name = `list${String(code).padStart(4, "0")}.html`;
  return cachedPage(path.join(JR_DIR, name), `${JR_ORIGIN}/timetable/${name}`, REQUEST_GAP_MS);
}

async function readJrStationNames(indexFile: string): Promise<Map<number, string>> {
  if (!existsSync(indexFile)) return new Map();
  const stored = parseJson<Record<string, string>>(await readFile(indexFile, "utf8"), indexFile);
  return new Map(Object.entries(stored).map(([code, name]) => [Number(code), name]));
}

async function writeJrStationNames(indexFile: string, names: Map<number, string>): Promise<void> {
  await mkdir(JR_DIR, { recursive: true });
  await writeFile(indexFile, JSON.stringify(Object.fromEntries(names)));
}

/** The station codes behind each station name. The codes are not published as a table, so every list page is read. */
async function jrStationCodes(): Promise<Map<string, number[]>> {
  const indexFile = path.join(JR_DIR, "station-index.json");
  const names = await readJrStationNames(indexFile);
  let fetched = 0;
  for (let code = 1; code <= MAX_JR_CODE; code++) {
    if (names.has(code)) continue;
    const html = await jrListPage(code);
    names.set(code, html === null ? "" : (parseJrStationName(html) ?? ""));
    fetched++;
    if (fetched % 100 === 0) {
      await writeJrStationNames(indexFile, names);
      console.log(
        `fetch:last-train — JR East station pages read: ${String(code)}/${String(MAX_JR_CODE)}`,
      );
    }
  }
  await writeJrStationNames(indexFile, names);

  const codesByName = new Map<string, number[]>();
  for (const [code, name] of names) {
    if (name === "") continue;
    const codes = codesByName.get(name) ?? [];
    codes.push(code);
    codesByName.set(name, codes);
  }
  return codesByName;
}

function jrTimetableTimes(url: string): Promise<string[]> {
  const cacheFile = path.join(JR_DIR, `tt-${url.split("/").pop()}.json`);
  return cachedJson(cacheFile, async () => {
    const html = await politeGet(url, REQUEST_GAP_MS);
    return html === null ? [] : parseJrTimetableTimes(html.toString("utf8"));
  });
}

async function jrRowsForStation(name: string, codes: readonly number[]): Promise<LastTrainRow[]> {
  const rows: LastTrainRow[] = [];
  for (const code of codes) {
    const listPage = await jrListPage(code);
    if (listPage === null) continue;
    for (const link of parseJrListLinks(listPage)) {
      if (JR_SKIP_LINE.test(link.line)) continue;
      const url = new URL(link.href, `${JR_ORIGIN}/timetable/`).toString();
      const last = lastDeparture(await jrTimetableTimes(url));
      if (last === null) continue;
      rows.push({
        operatorJa: JR_OPERATOR,
        stationJa: name,
        lineJa: link.line,
        directionJa: link.direction,
        lastDeparture: last,
        sourceUrl: url,
      });
    }
  }
  return rows;
}

async function fetchJrEast(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const codesByName = await jrStationCodes();
  const rows: LastTrainRow[] = [];
  let found = 0;
  for (const name of [...wanted].sort()) {
    const codes = codesByName.get(name) ?? codesByName.get(name.replace(/駅$/, ""));
    if (!codes) continue;
    found++;
    rows.push(...(await jrRowsForStation(name, codes)));
  }
  console.log(
    `fetch:last-train — JR East: ${String(found)} of ${String(wanted.size)} stations found, ${String(rows.length)} line directions`,
  );
  return rows;
}

async function main(): Promise<void> {
  const toeiOnly = process.argv.includes("--toei-only");
  const withPrivate = !toeiOnly && !process.argv.includes("--no-private");

  const rows = await fetchToei();
  console.log(`fetch:last-train — Toei: ${String(rows.length)} station line directions`);
  if (!toeiOnly) {
    const stations = await withPool(loadStationNames);
    rows.push(...(await fetchJrEast(stations.jrEast)));
    if (withPrivate) rows.push(...(await fetchPrivateRailways(stations.all)));
  }

  const fetchedOn = new Date().toISOString().slice(0, 10);
  await writeFile(LAST_TRAINS_CSV, lastTrainCsv(rows, fetchedOn));
  console.log(`fetch:last-train — wrote ${String(rows.length)} rows to data/last-trains.csv`);
}

runIfMain(import.meta.url, main);
