// Last weekday departures from private railways, read from the operators' own timetable pages or
// the timetable service they link to. Same semantics as fetch-last-train.ts.
//
// Not covered: Tokyo Metro (Akamai denies non-browser clients, robots.txt included), Tobu (its
// station pages link only to NAVITIME's public site, which answers 403 to scripts), Keisei and
// Keikyu (their ekitan timetables disallow ClaudeBot in robots.txt) and Tokyo Monorail (a Nuxt app
// that needs more than a plain request). Nothing is guessed.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  cachedPage,
  lastDeparture,
  parseJson,
  politeGet,
  RAW_LAST_TRAIN_DIR,
  stripTags,
  type LastTrainRow,
} from "./last-train/common.js";

const GAP_MS = 1600;

const KEIO_LIST = "https://www.keio.co.jp/train/station/";
const KEIO_API = "https://transfer-train.navitime.biz/api/keio";
const ODAKYU_LIST = "https://www.odakyu.jp/station/";
const ODAKYU_PAGE = "https://transfer.navitime.biz/odakyu-transit/smart/diagram/Search";
const SEIBU_JS = "https://seibu.ekitan.com/build/assets/time1.js";
const SEIBU_PAGE = "https://seibu.ekitan.com/norikae/timetable/station";
const TOKYU_LIST = "https://www.tokyu.co.jp/railway/timetable/";
const YKM_MASTER = "https://ykm.jcld.jp/YKM_DATA/Route/PRD/master";
const RINKAI_ORIGIN = "https://www.twr.co.jp";

// Hakone Tozan and the other lines outside Tokyo are left out.
const ODAKYU_LINES: Record<string, string> = {
  "00000686": "小田原線",
  "00000685": "江ノ島線",
  "00000688": "多摩線",
};

const pad2 = (s: string): string => s.padStart(2, "0");

export function parseKeioStationIds(html: string): string[] {
  const ids = new Set<string>();
  for (const m of html.matchAll(/timetable\?station=(\d+)&(?:amp;)?line=/g)) {
    if (m[1]) ids.add(m[1]);
  }
  return [...ids];
}

interface KeioLines {
  lines: { id: string; name: string; directions: { id: number; name: string }[] }[];
  stations: { name: string };
}

export interface KeioStationLines {
  stationJa: string;
  lines: { line: string; lineJa: string; directions: { id: number; name: string }[] }[];
}

export function parseKeioLines(json: string): KeioStationLines {
  const d = parseJson<KeioLines>(json, "Keio station lines");
  return {
    stationJa: d.stations.name,
    lines: d.lines.map((l) => ({ line: l.id, lineJa: l.name, directions: l.directions })),
  };
}

interface KeioTimetable {
  timetables: {
    target: string;
    operations: { minutes: { time: string }[] }[];
  }[];
}

/**
 * "HH:MM" of every weekday departure on a Keio timetable JSON. The flag
 * `is_departure` only marks trains that start at the station (through trains
 * from another operator or station are false), so it is not a filter.
 */
export function parseKeioTimes(json: string): string[] {
  const d = parseJson<KeioTimetable>(json, "Keio timetable");
  const times: string[] = [];
  for (const t of d.timetables) {
    if (t.target !== "weekday") continue;
    for (const op of t.operations) {
      for (const m of op.minutes) {
        const hm = /T(\d{2}:\d{2}):/.exec(m.time);
        if (hm?.[1]) times.push(hm[1]);
      }
    }
  }
  return times;
}

export interface OdakyuLink {
  startId: string;
  linkId: string;
}

export function parseOdakyuLinks(html: string): OdakyuLink[] {
  const seen = new Map<string, OdakyuLink>();
  for (const m of html.matchAll(/timetable\/(?:up|down)\/\?startId=(\d+)&(?:amp;)?linkId=(\d+)/g)) {
    if (m[1] && m[2]) seen.set(`${m[1]}|${m[2]}`, { startId: m[1], linkId: m[2] });
  }
  return [...seen.values()];
}

export function parseOdakyuPage(html: string): {
  stationJa: string | null;
  directionJa: string;
  times: string[];
} {
  const station = /station-name-area[\s\S]*?<span aria-hidden="true">([^<]+)<\/span>/.exec(html);
  const heading = /<div class="station-pole-area[^"]*">\s*([^<]*?)\s*<span/.exec(html);
  const times: string[] = [];
  for (const block of html.split(/<div class="hour-frame"/).slice(1)) {
    const hour = /value="(\d+)"/.exec(block);
    if (!hour?.[1] || !/class="hour-title WEEKDAY"/.test(block)) continue;
    for (const m of block.matchAll(/<span class="minute-d_\d+">\s*(\d{2})\s*<\/span>/g)) {
      if (m[1]) times.push(`${pad2(hour[1])}:${m[1]}`);
    }
  }
  return {
    stationJa: station?.[1]?.trim() ?? null,
    directionJa: heading?.[1] ?? "",
    times,
  };
}

export interface SeibuStationLine {
  code: string;
  stationJa: string;
  lineJa: string;
  directions: string[];
}

export function parseSeibuStationTable(js: string): SeibuStationLine[] {
  const out: SeibuStationLine[] = [];
  const re =
    /"(\d+-\d+)":\{station:\{A:\{code:"[^"]*"\},stationName:"([^"]+)"\},line:\{A:\{code:"[^"]*"\},lineName:"([^"]+)"\},direction:\[((?:\{A:\{code:"\d"\},directionName:"[^"]*"\},?)+)\]/g;
  for (const m of js.matchAll(re)) {
    if (!m[1] || !m[2] || !m[3] || !m[4]) continue;
    const directions = [...m[4].matchAll(/A:\{code:"(\d)"\}/g)].map((d) => `d${d[1] ?? ""}`);
    out.push({ code: m[1], stationJa: m[2], lineJa: m[3], directions });
  }
  return out;
}

const fullWidthDigits = (s: string): string =>
  s.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10));

export function parseSeibuTimes(html: string): string[] {
  const times: string[] = [];
  for (const row of html.split(/<tr>/).slice(1)) {
    const hour = /id="time_p_d_(\d+)"/.exec(row);
    if (!hour?.[1]) continue;
    for (const m of row.matchAll(/class="ekptime[^"]*">\s*([０-９0-9]+)\s*</g)) {
      if (m[1]) times.push(`${pad2(hour[1])}:${pad2(fullWidthDigits(m[1]))}`);
    }
  }
  return times;
}

export function parseYurikamomeStations(json: string): { id: string; stationJa: string }[] {
  const stations = parseJson<{ ID: string; N: string }[]>(json, "Yurikamome stations");
  return stations.map((s) => ({ id: s.ID, stationJa: s.N }));
}

/**
 * Weekday departures per direction (D: 0 toward 新橋, 1 toward 豊洲) of a Yurikamome
 * diagrams/{station}.json. T is "HMM" or "HHMM" and hour 24 means after midnight; S "0" is weekday.
 */
export function parseYurikamomeTimes(json: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of parseJson<{ S: string; D: string; T: string }[]>(json, "Yurikamome diagram")) {
    if (e.S !== "0" || !/^\d{3,4}$/.test(e.T)) continue;
    const hour = Number(e.T.slice(0, -2)) % 24;
    const times = out.get(e.D) ?? [];
    times.push(`${pad2(String(hour))}:${e.T.slice(-2)}`);
    out.set(e.D, times);
  }
  return out;
}

interface TxStop {
  name: string;
  dep_or_arv: string;
  times: (string | null)[];
}

export function parseTxStops(json: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const stop of parseJson<{ stops: TxStop[] }>(json, "Tsukuba Express timetable").stops) {
    if (stop.dep_or_arv !== "発") continue;
    const times = stop.times
      .filter((t): t is string => t !== null && /^\d{1,2}:\d{2}$/.test(t))
      .map((t) => t.padStart(5, "0"));
    out.set(stop.name, times);
  }
  return out;
}

export function parseRinkaiStationPages(html: string): { stationJa: string; tabId: string }[] {
  return [...html.matchAll(/tabid\/(\d+)\/Default\.aspx"[^>]*>([^<]+?)駅 標準時刻表/g)].flatMap(
    (m) => (m[1] && m[2] ? [{ stationJa: m[2], tabId: m[1] }] : []),
  );
}

export function parseRinkaiWeekday(html: string): { directionJa: string; times: string[] }[] {
  const out: { directionJa: string; times: string[] }[] = [];
  for (const block of html.split(/<h3>平日[\s\u3000]+/).slice(1)) {
    const directionJa = /^([^<]+)<\/h3>/.exec(block)?.[1]?.trim();
    const table = /<table[\s\S]*?<\/table>/.exec(block)?.[0];
    if (!directionJa || !table) continue;
    const times: string[] = [];
    for (const row of table.split(/<tr>/).slice(1)) {
      const hour = /<th[^>]*>(\d+)<\/th>/.exec(row)?.[1];
      if (hour === undefined) continue;
      for (const m of row.matchAll(/<a [^>]*>(\d{1,2})<\/a>/g)) {
        if (m[1]) times.push(`${pad2(String(Number(hour) % 24))}:${pad2(m[1])}`);
      }
    }
    out.push({ directionJa, times });
  }
  return out;
}

export interface TokyuPdfLink {
  stationJa: string;
  lineCode: string;
  directionJa: string;
  href: string;
}

export const TOKYU_LINES: Record<string, string> = {
  ty: "東横線",
  mg: "目黒線",
  sh: "新横浜線",
  dt: "田園都市線",
  om: "大井町線",
  ik: "池上線",
  tm: "多摩川線",
  sg: "世田谷線",
  kd: "こどもの国線",
};

export function parseTokyuPdfLinks(html: string): TokyuPdfLink[] {
  const links: TokyuPdfLink[] = [];
  for (const block of html.split(/<h3 class="portal-timetable-pdf__station-name">/).slice(1)) {
    const name = /^([^<]+)</.exec(block)?.[1]?.trim();
    if (!name) continue;
    for (const m of block.matchAll(
      /href="(\/railway\/timetable\/pdf\/[^"]*?_([a-z]{2})\d+_[^"]*\.pdf)"[\s\S]*?link-title">([\s\S]*?)<(?:span|\/p)/g,
    )) {
      if (!m[1] || !m[2] || !m[3]) continue;
      links.push({ stationJa: name, lineCode: m[2], directionJa: stripTags(m[3]), href: m[1] });
    }
  }
  return links;
}

interface OcrReading {
  numbers: number[];
  afterMarker: number[];
}
interface OcrRow {
  readings: OcrReading[];
  ink: number;
}

type RowReading = { kind: "time"; hhmm: string } | { kind: "empty" } | { kind: "unreadable" };

const UNREADABLE: RowReading = { kind: "unreadable" };
const EMPTY_ROW: RowReading = { kind: "empty" };
const EMPTY_ROW_MAX_INK = 120;

function readingPick(reading: OcrReading, hour: number): string | null {
  const afterMarker = reading.afterMarker.at(-1);
  if (afterMarker !== undefined) return `01:${pad2(String(afterMarker))}`;
  const minute = reading.numbers.at(-1);
  if (minute === undefined) return null;
  return `${pad2(String(hour))}:${pad2(String(minute))}`;
}

function readOcrRow(row: OcrRow, hour: number): RowReading {
  const [first, ...others] = row.readings.map((reading) => readingPick(reading, hour));
  const readingsAgree = first !== undefined && others.every((pick) => pick === first);
  if (!readingsAgree) return UNREADABLE;
  if (first === null) return row.ink > EMPTY_ROW_MAX_INK ? UNREADABLE : EMPTY_ROW;
  return { kind: "time", hhmm: first };
}

function isRowPair(rows: OcrRow[] | undefined): rows is [OcrRow, OcrRow] {
  return rows?.length === 2;
}

/**
 * The last weekday departure from the OCR of the last two hour rows (23 and 0) of a Tokyu PDF.
 * A time is accepted only when both readings agree on it, and a row with ink but no
 * recognised minute is a failed read, not an empty row. Null otherwise.
 */
export function tokyuLastFromOcr(json: string): string | null {
  const { rows } = parseJson<{ rows?: OcrRow[] }>(json, "Tokyu OCR");
  if (!isRowPair(rows)) return null;
  const [evening, night] = rows;

  const nightReading = readOcrRow(night, 0);
  if (nightReading.kind === "unreadable") return null;
  if (nightReading.kind === "time") return nightReading.hhmm;

  const eveningReading = readOcrRow(evening, 23);
  return eveningReading.kind === "time" ? eveningReading.hhmm : null;
}

interface RowParts {
  operatorJa: string;
  stationJa: string;
  lineJa: string;
  directionJa: string;
  times: readonly string[];
  sourceUrl: string;
}

function addRow(rows: LastTrainRow[], parts: RowParts): void {
  const { times, ...rest } = parts;
  const last = lastDeparture(times);
  if (last !== null) rows.push({ ...rest, lastDeparture: last });
}

async function fetchKeio(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "keio");
  const list = await cachedPage(path.join(dir, "station-list.html.gz"), KEIO_LIST, GAP_MS);
  if (list === null) return [];
  const rows: LastTrainRow[] = [];
  for (const id of parseKeioStationIds(list)) {
    const linesUrl = `${KEIO_API}/station/${id}/lines?lang=ja`;
    const linesJson = await cachedPage(path.join(dir, `lines-${id}.json`), linesUrl, GAP_MS);
    if (linesJson === null) continue;
    const info = parseKeioLines(linesJson);
    if (!wanted.has(info.stationJa)) continue;
    for (const line of info.lines) {
      const isToei = line.lineJa.startsWith("都営");
      if (isToei) continue;
      for (const direction of line.directions) {
        const directionId = String(direction.id);
        const url = `${KEIO_API}/timetable/${id}/${line.line}/${directionId}?lang=ja`;
        const file = path.join(dir, `tt-${id}-${line.line}-${directionId}.json`);
        const json = await cachedPage(file, url, GAP_MS);
        if (json === null) continue;
        addRow(rows, {
          operatorJa: "京王電鉄",
          stationJa: info.stationJa,
          lineJa: line.lineJa,
          directionJa: direction.name,
          times: parseKeioTimes(json),
          sourceUrl: url,
        });
      }
    }
  }
  return rows;
}

async function fetchOdakyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "odakyu");
  const list = await cachedPage(path.join(dir, "station-list.html.gz"), ODAKYU_LIST, GAP_MS);
  if (list === null) return [];
  const rows: LastTrainRow[] = [];
  for (const link of parseOdakyuLinks(list)) {
    const lineJa = ODAKYU_LINES[link.linkId];
    if (!lineJa) continue;
    for (const direction of ["up", "down"]) {
      const url =
        `${ODAKYU_PAGE}?startId=${link.startId}&linkId=${link.linkId}` +
        `&direction=${direction}&nodeType=train&initDispWeekdayTab=`;
      const file = path.join(dir, `${link.startId}-${link.linkId}-${direction}.html.gz`);
      const html = await cachedPage(file, url, GAP_MS);
      if (html === null) continue;
      const page = parseOdakyuPage(html);
      if (!page.stationJa || !wanted.has(page.stationJa)) break;
      addRow(rows, {
        operatorJa: "小田急電鉄",
        stationJa: page.stationJa,
        lineJa,
        directionJa: page.directionJa,
        times: page.times,
        sourceUrl: url,
      });
    }
  }
  return rows;
}

async function fetchSeibu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "seibu");
  const js = await cachedPage(path.join(dir, "time1.js.gz"), SEIBU_JS, GAP_MS);
  if (js === null) return [];
  const rows: LastTrainRow[] = [];
  for (const entry of parseSeibuStationTable(js)) {
    if (!wanted.has(entry.stationJa)) continue;
    for (const direction of entry.directions) {
      const url = `${SEIBU_PAGE}/${entry.code}/${direction}?dw=0`;
      const html = await cachedPage(
        path.join(dir, `${entry.code}-${direction}.html.gz`),
        url,
        GAP_MS,
      );
      if (html === null) continue;
      const heading = new RegExp(
        `href="/norikae/timetable/station/${entry.code}/${direction}">([^<]+)</a>`,
      ).exec(html);
      addRow(rows, {
        operatorJa: "西武鉄道",
        stationJa: entry.stationJa,
        lineJa: entry.lineJa,
        directionJa: heading?.[1]?.trim() ?? direction,
        times: parseSeibuTimes(html),
        sourceUrl: url,
      });
    }
  }
  return rows;
}

function hasTool(name: string): boolean {
  return spawnSync("which", [name]).status === 0;
}

function buildOcrBinary(dir: string): string {
  const binary = path.join(dir, "tokyu-timetable-ocr");
  if (existsSync(binary)) return binary;
  const source = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "tokyu-timetable-ocr.swift",
  );
  const built = spawnSync("swiftc", ["-O", source, "-o", binary], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(`swiftc failed: ${built.stderr}`);
  return binary;
}

/** The OCR JSON of a station timetable PDF, cached next to it. Null when the PDF is not served. */
async function ocrTokyuPdf(url: string, dir: string, binary: string): Promise<string | null> {
  const base = path.basename(url, ".pdf");
  const ocrFile = path.join(dir, `${base}.ocr.json`);
  if (existsSync(ocrFile)) return readFile(ocrFile, "utf8");

  const pdfFile = path.join(dir, `${base}.pdf`);
  if (!existsSync(pdfFile)) {
    const pdf = await politeGet(url, GAP_MS);
    if (pdf === null) return null;
    await writeFile(pdfFile, pdf);
  }
  const png = path.join(dir, `${base}.png`);
  const prefix = png.replace(/\.png$/, "");
  spawnSync("pdftoppm", [
    "-r",
    "150",
    "-png",
    "-singlefile",
    "-f",
    "1",
    "-l",
    "1",
    pdfFile,
    prefix,
  ]);
  const ocr = spawnSync(binary, [png], { encoding: "utf8" });
  await rm(png, { force: true });
  const json = ocr.stdout.trim() || '{"error":"no output"}';
  await writeFile(ocrFile, json);
  return json;
}

/**
 * Tokyu publishes station timetables as PDFs of drawn numbers with no text layer, so they are read
 * with Apple's Vision text recognition (tokyu-timetable-ocr.swift). That needs macOS, swiftc and
 * pdftoppm; elsewhere the Tokyu stations have no last train.
 */
async function fetchTokyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const rows: LastTrainRow[] = [];
  if (process.platform !== "darwin" || !hasTool("swiftc") || !hasTool("pdftoppm")) {
    console.log("fetch:last-train — Tokyu skipped: needs macOS with swiftc and pdftoppm");
    return rows;
  }
  const dir = path.join(RAW_LAST_TRAIN_DIR, "tokyu");
  await mkdir(dir, { recursive: true });
  const binary = buildOcrBinary(dir);
  const list = await cachedPage(path.join(dir, "timetable-list.html.gz"), TOKYU_LIST, GAP_MS);
  if (list === null) return [];

  let unreadable = 0;
  const seen = new Set<string>();
  for (const link of parseTokyuPdfLinks(list)) {
    if (!wanted.has(link.stationJa) || seen.has(link.href)) continue;
    seen.add(link.href);
    const lineJa = TOKYU_LINES[link.lineCode];
    if (!lineJa) continue;
    const url = new URL(link.href, TOKYU_LIST).toString();
    const ocrJson = await ocrTokyuPdf(url, dir, binary);
    if (ocrJson === null) continue;
    const last = tokyuLastFromOcr(ocrJson);
    if (last === null) {
      unreadable++;
      continue;
    }
    addRow(rows, {
      operatorJa: "東急電鉄",
      stationJa: link.stationJa,
      lineJa,
      directionJa: link.directionJa,
      times: [last],
      sourceUrl: url,
    });
  }
  console.log(`fetch:last-train — Tokyu: ${String(unreadable)} PDFs unreadable (no row written)`);
  return rows;
}

async function fetchYurikamome(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "yurikamome");
  const namesFile = path.join(dir, "station_names.json");
  const namesJson = await cachedPage(namesFile, `${YKM_MASTER}/station_names.json`, GAP_MS);
  if (namesJson === null) return [];
  const directionNames: Record<string, string> = { "0": "新橋方面", "1": "豊洲方面" };
  const rows: LastTrainRow[] = [];
  for (const station of parseYurikamomeStations(namesJson)) {
    if (!wanted.has(station.stationJa)) continue;
    const url = `${YKM_MASTER}/diagrams/${station.id}.json`;
    const json = await cachedPage(path.join(dir, `diagrams-${station.id}.json`), url, GAP_MS);
    if (json === null) continue;
    for (const [direction, times] of parseYurikamomeTimes(json)) {
      addRow(rows, {
        operatorJa: "ゆりかもめ",
        stationJa: station.stationJa,
        lineJa: "ゆりかもめ",
        directionJa: directionNames[direction] ?? direction,
        times,
        sourceUrl: url,
      });
    }
  }
  return rows;
}

async function fetchTsukubaExpress(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "tx");
  const rows: LastTrainRow[] = [];
  for (const [direction, directionJa] of [
    ["1", "つくば方面"],
    ["0", "秋葉原方面"],
  ] as const) {
    const url = `https://transfer-train.navitime.biz/api/tx/trains/timetable/weekday/${direction}?lang=ja`;
    const json = await cachedPage(path.join(dir, `weekday-${direction}.json`), url, GAP_MS);
    if (json === null) continue;
    for (const [stationJa, times] of parseTxStops(json)) {
      if (!wanted.has(stationJa)) continue;
      addRow(rows, {
        operatorJa: "首都圏新都市鉄道",
        stationJa,
        lineJa: "つくばエクスプレス",
        directionJa,
        times,
        sourceUrl: url,
      });
    }
  }
  return rows;
}

async function fetchRinkai(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(RAW_LAST_TRAIN_DIR, "rinkai");
  const routeUrl = `${RINKAI_ORIGIN}/route/tabid/102/Default.aspx`;
  const list = await cachedPage(path.join(dir, "route.html.gz"), routeUrl, GAP_MS);
  if (list === null) return [];
  const rows: LastTrainRow[] = [];
  for (const station of parseRinkaiStationPages(list)) {
    if (!wanted.has(station.stationJa)) continue;
    const url = `${RINKAI_ORIGIN}/route/tabid/${station.tabId}/Default.aspx`;
    const html = await cachedPage(path.join(dir, `tabid-${station.tabId}.html.gz`), url, GAP_MS);
    if (html === null) continue;
    for (const weekday of parseRinkaiWeekday(html)) {
      addRow(rows, {
        operatorJa: "東京臨海高速鉄道",
        stationJa: station.stationJa,
        lineJa: "りんかい線",
        directionJa: weekday.directionJa,
        times: weekday.times,
        sourceUrl: url,
      });
    }
  }
  return rows;
}

/** Fetchers run one after another so requests to the operators stay one at a time. */
export async function fetchPrivateRailways(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const rows: LastTrainRow[] = [];
  for (const [name, fetcher] of [
    ["Keio", fetchKeio],
    ["Odakyu", fetchOdakyu],
    ["Seibu", fetchSeibu],
    ["Tokyu", fetchTokyu],
    ["Yurikamome", fetchYurikamome],
    ["Tsukuba Express", fetchTsukubaExpress],
    ["Rinkai", fetchRinkai],
  ] as const) {
    const part = await fetcher(wanted);
    console.log(`fetch:last-train — ${name}: ${String(part.length)} station line directions`);
    rows.push(...part);
  }
  return rows;
}
