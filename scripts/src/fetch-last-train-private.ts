// Last weekday departures from private railways, for `pnpm fetch:last-train`
// (the Toei and JR East part lives in fetch-last-train.ts). Same semantics: the
// latest weekday departure from a station, per line and direction.
//
// Sources, all the operators' own timetable pages or the timetable service they
// link to from their station pages. No page is script-rendered for the data we
// need, so plain HTTP is enough (no browser):
//   - Keio: station pages at keio.co.jp link NAVITIME's single-page timetable
//     (transfer-train.navitime.biz/keio). That page loads its own JSON,
//     /api/keio/station/{id}/lines and /api/keio/timetable/{id}/{line}/{direction},
//     which is what is read here.
//   - Odakyu: odakyu.jp/station embeds NAVITIME's server-rendered timetable
//     (transfer.navitime.biz/odakyu-transit/smart/diagram/Search); the weekday hour
//     blocks are read from the HTML.
//   - Seibu: seiburail's timetable is hosted by ekitan (seibu.ekitan.com). The station,
//     line and direction table is in its own script (time1.js); the weekday page of
//     each is server-rendered HTML.
//   - Tokyu: tokyu.co.jp/railway/timetable/ lists one PDF per station and direction.
//     The PDFs are drawn graphics with no text layer, so the last two hour rows of the
//     weekday panel are read with Apple's Vision text recognition (macOS only). A time is
//     kept only when two readings at different scales agree; 21 of 137 PDFs gave no
//     usable reading and have no row.
//   - Yurikamome: the JSON its own station pages load (ykm.jcld.jp .../master/diagrams/{n}.json).
//   - Tsukuba Express: NAVITIME's train timetable JSON that mir.co.jp links
//     (transfer-train.navitime.biz/api/tx/trains/timetable/weekday/{0,1}), one file per
//     direction holding every train's time at every station; the 発 rows are read.
//   - Rinkai: the static station timetable pages on twr.co.jp (weekday table per direction).
//
// Not covered, and why (checked 2026-12-06): Tokyo Metro (Akamai denies non-browser
// clients, robots.txt included), Tobu (station pages link only to NAVITIME's public
// site, which answers 403 to scripts), Keisei and Keikyu (timetables are on ekitan
// sites whose robots.txt disallows ClaudeBot by name; left alone), Tokyo Monorail
// (a Nuxt app whose timetable needs more than a plain request; not attempted). Nothing is guessed.
//
// Politeness: one request at a time, at least 1.6 s apart, a generic user agent,
// every raw response cached under data/raw/last-train/ (a rerun makes no request
// for a page it has).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

import { lastDeparture, type LastTrainRow } from "./fetch-last-train.js";

const OUT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/raw/last-train",
);
const GAP_MS = 1600;
const USER_AGENT = "matchi-research/1.0 (public timetable pages, one request at a time)";

const KEIO_LIST = "https://www.keio.co.jp/train/station/";
const KEIO_API = "https://transfer-train.navitime.biz/api/keio";
const ODAKYU_LIST = "https://www.odakyu.jp/station/";
const ODAKYU_PAGE = "https://transfer.navitime.biz/odakyu-transit/smart/diagram/Search";
const SEIBU_JS = "https://seibu.ekitan.com/build/assets/time1.js";
const SEIBU_PAGE = "https://seibu.ekitan.com/norikae/timetable/station";

// ---------- Pure parsing (tested) ----------

const pad2 = (s: string): string => s.padStart(2, "0");

/** Navitime station ids on a Keio station list page. */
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

export function parseKeioLines(json: string): {
  stationJa: string;
  lines: { line: string; lineJa: string; directions: { id: number; name: string }[] }[];
} {
  const d = JSON.parse(json) as KeioLines;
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
  const d = JSON.parse(json) as KeioTimetable;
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

/** One entry per station and line on the Odakyu station list. */
export function parseOdakyuLinks(html: string): OdakyuLink[] {
  const seen = new Map<string, OdakyuLink>();
  for (const m of html.matchAll(/timetable\/(?:up|down)\/\?startId=(\d+)&(?:amp;)?linkId=(\d+)/g)) {
    if (m[1] && m[2]) seen.set(`${m[1]}|${m[2]}`, { startId: m[1], linkId: m[2] });
  }
  return [...seen.values()];
}

/** Station, direction heading and weekday times of an Odakyu timetable page. */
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

/** The station, line and direction table inside seibu.ekitan.com's time1.js. */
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

/** "HH:MM" of every train in the weekday table of an ekitan Seibu station page. */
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

/** Station id and name pairs of Yurikamome's station_names.json. */
export function parseYurikamomeStations(json: string): { id: string; stationJa: string }[] {
  return (JSON.parse(json) as { ID: string; N: string }[]).map((s) => ({ id: s.ID, stationJa: s.N }));
}

/**
 * Weekday departures per direction (D: 0 toward 新橋, 1 toward 豊洲) of a Yurikamome
 * diagrams/{station}.json. T is "HMM" or "HHMM" and hour 24 means after midnight; S "0" is weekday.
 */
export function parseYurikamomeTimes(json: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of JSON.parse(json) as { S: string; D: string; T: string }[]) {
    if (e.S !== "0" || !/^\d{3,4}$/.test(e.T)) continue;
    const hour = Number(e.T.slice(0, -2)) % 24;
    out.set(e.D, [...(out.get(e.D) ?? []), `${pad2(String(hour))}:${e.T.slice(-2)}`]);
  }
  return out;
}

interface TxStop {
  name: string;
  dep_or_arv: string;
  times: (string | null)[];
}

/** Departure times (発 rows) of every station on a Tsukuba Express train timetable JSON. */
export function parseTxStops(json: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const stop of (JSON.parse(json) as { stops: TxStop[] }).stops) {
    if (stop.dep_or_arv !== "発") continue;
    const times = stop.times
      .filter((t): t is string => t !== null && /^\d{1,2}:\d{2}$/.test(t))
      .map((t) => t.padStart(5, "0"));
    out.set(stop.name, times);
  }
  return out;
}

/** Station names and timetable page ids on the Rinkai route page. */
export function parseRinkaiStationPages(html: string): { stationJa: string; tabId: string }[] {
  return [...html.matchAll(/tabid\/(\d+)\/Default\.aspx"[^>]*>([^<]+?)駅 標準時刻表/g)].flatMap((m) =>
    m[1] && m[2] ? [{ stationJa: m[2], tabId: m[1] }] : [],
  );
}

/** Weekday direction headings and their times on a Rinkai station page. */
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

/** The station timetable PDFs listed on tokyu.co.jp/railway/timetable/, by station and direction. */
export function parseTokyuPdfLinks(html: string): TokyuPdfLink[] {
  const links: TokyuPdfLink[] = [];
  for (const block of html.split(/<h3 class="portal-timetable-pdf__station-name">/).slice(1)) {
    const name = /^([^<]+)</.exec(block)?.[1]?.trim();
    if (!name) continue;
    for (const m of block.matchAll(
      /href="(\/railway\/timetable\/pdf\/[^"]*?_([a-z]{2})\d+_[^"]*\.pdf)"[\s\S]*?link-title">([\s\S]*?)<(?:span|\/p)/g,
    )) {
      if (!m[1] || !m[2] || !m[3]) continue;
      const direction = m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      links.push({ stationJa: name, lineCode: m[2], directionJa: direction, href: m[1] });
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

/**
 * The last weekday departure from the OCR of the last two hour rows (23 and 0) of a Tokyu PDF.
 * A time is accepted only when both readings agree on it, and a row with ink but no
 * recognised minute is a failed read, not an empty row. Null otherwise.
 */
export function tokyuLastFromOcr(json: string): string | null {
  const parsed = JSON.parse(json) as { rows?: OcrRow[]; error?: string };
  const rows = parsed.rows;
  if (!rows || rows.length !== 2) return null;
  const lastOfRow = (row: OcrRow, hour: number): string | null | "unreadable" => {
    const picks = row.readings.map((r) => {
      if (r.afterMarker.length > 0) return `01:${pad2(String(r.afterMarker[r.afterMarker.length - 1]))}`;
      const n = r.numbers[r.numbers.length - 1];
      return n === undefined ? null : `${pad2(String(hour))}:${pad2(String(n))}`;
    });
    if (picks.length === 0 || picks.some((p) => p !== picks[0])) return "unreadable";
    if (picks[0] === null) return row.ink > 120 ? "unreadable" : null;
    return picks[0] ?? null;
  };
  const night = lastOfRow(rows[1] as OcrRow, 0);
  if (night === "unreadable") return null;
  if (night !== null) return night;
  const evening = lastOfRow(rows[0] as OcrRow, 23);
  return evening === "unreadable" ? null : evening;
}

// ---------- Network (not tested) ----------

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let lastRequestAt = 0;

/** GET with a 1.6 s gap and a retry on 5xx. Null on 404. */
async function politeFetch(url: string): Promise<Buffer | null> {
  for (let attempt = 1; ; attempt++) {
    const wait = lastRequestAt + GAP_MS * attempt - Date.now();
    if (wait > 0) await sleep(wait);
    let res: Response | null = null;
    try {
      res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    } catch (err) {
      if (attempt === 4) throw err;
    }
    lastRequestAt = Date.now();
    if (res) {
      if (res.status === 404) return null;
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status < 500 || attempt === 4) throw new Error(`${url}: HTTP ${String(res.status)}`);
    }
  }
}

/** Text of `url`, cached at `cacheFile` (gzip when it ends in .gz). Null on 404. */
async function cachedGet(cacheFile: string, url: string): Promise<string | null> {
  if (existsSync(cacheFile)) {
    const raw = await readFile(cacheFile);
    return cacheFile.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  }
  const bytes = await politeFetch(url);
  if (bytes === null) return null;
  await mkdir(path.dirname(cacheFile), { recursive: true });
  await writeFile(cacheFile, cacheFile.endsWith(".gz") ? gzipSync(bytes) : bytes);
  return bytes.toString("utf8");
}

function row(
  operatorJa: string,
  stationJa: string,
  lineJa: string,
  directionJa: string,
  times: readonly string[],
  sourceUrl: string,
): LastTrainRow | null {
  const last = lastDeparture(times);
  return last === null
    ? null
    : { operatorJa, stationJa, lineJa, directionJa, lastDeparture: last, sourceUrl };
}

const pushRow = (rows: LastTrainRow[], r: LastTrainRow | null): void => {
  if (r) rows.push(r);
};

async function fetchKeio(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "keio");
  const list = await cachedGet(path.join(dir, "station-list.html.gz"), KEIO_LIST);
  const rows: LastTrainRow[] = [];
  if (list === null) return rows;
  for (const id of parseKeioStationIds(list)) {
    const linesUrl = `${KEIO_API}/station/${id}/lines?lang=ja`;
    const linesJson = await cachedGet(path.join(dir, `lines-${id}.json`), linesUrl);
    if (linesJson === null) continue;
    const info = parseKeioLines(linesJson);
    if (!wanted.has(info.stationJa)) continue;
    for (const line of info.lines) {
      if (/^都営/.test(line.lineJa)) continue; // Toei, already covered from ODPT
      for (const direction of line.directions) {
        const url = `${KEIO_API}/timetable/${id}/${line.line}/${String(direction.id)}?lang=ja`;
        const json = await cachedGet(
          path.join(dir, `tt-${id}-${line.line}-${String(direction.id)}.json`),
          url,
        );
        if (json === null) continue;
        pushRow(
          rows,
          row("京王電鉄", info.stationJa, line.lineJa, direction.name, parseKeioTimes(json), url),
        );
      }
    }
  }
  return rows;
}

const ODAKYU_LINES: Record<string, string> = {
  "00000686": "小田原線",
  "00000685": "江ノ島線",
  "00000688": "多摩線",
};

async function fetchOdakyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "odakyu");
  const list = await cachedGet(path.join(dir, "station-list.html.gz"), ODAKYU_LIST);
  const rows: LastTrainRow[] = [];
  if (list === null) return rows;
  for (const link of parseOdakyuLinks(list)) {
    const lineJa = ODAKYU_LINES[link.linkId];
    if (!lineJa) continue; // Hakone Tozan and others outside Tokyo
    for (const direction of ["up", "down"]) {
      const url =
        `${ODAKYU_PAGE}?startId=${link.startId}&linkId=${link.linkId}` +
        `&direction=${direction}&nodeType=train&initDispWeekdayTab=`;
      const html = await cachedGet(
        path.join(dir, `${link.startId}-${link.linkId}-${direction}.html.gz`),
        url,
      );
      if (html === null) continue;
      const page = parseOdakyuPage(html);
      if (!page.stationJa || !wanted.has(page.stationJa)) break;
      pushRow(rows, row("小田急電鉄", page.stationJa, lineJa, page.directionJa, page.times, url));
    }
  }
  return rows;
}

async function fetchSeibu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "seibu");
  const js = await cachedGet(path.join(dir, "time1.js.gz"), SEIBU_JS);
  const rows: LastTrainRow[] = [];
  if (js === null) return rows;
  for (const entry of parseSeibuStationTable(js)) {
    if (!wanted.has(entry.stationJa)) continue;
    for (const d of entry.directions) {
      const url = `${SEIBU_PAGE}/${entry.code}/${d}?dw=0`;
      const html = await cachedGet(path.join(dir, `${entry.code}-${d}.html.gz`), url);
      if (html === null) continue;
      const heading = new RegExp(
        `href="/norikae/timetable/station/${entry.code}/${d}">([^<]+)</a>`,
      ).exec(html);
      pushRow(
        rows,
        row("西武鉄道", entry.stationJa, entry.lineJa, heading?.[1]?.trim() ?? d, parseSeibuTimes(html), url),
      );
    }
  }
  return rows;
}

const TOKYU_LIST = "https://www.tokyu.co.jp/railway/timetable/";

const hasTool = (name: string): boolean => spawnSync("which", [name]).status === 0;

/**
 * Tokyu publishes station timetables as PDFs of drawn numbers with no text layer. They are
 * rendered with pdftoppm and the last two hour rows of the weekday panel are read with
 * Apple's Vision text recognition (tokyu-timetable-ocr.swift), so this part needs macOS,
 * swiftc and pdftoppm; elsewhere it is skipped and the Tokyu stations have no last train.
 */
async function fetchTokyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const rows: LastTrainRow[] = [];
  if (process.platform !== "darwin" || !hasTool("swiftc") || !hasTool("pdftoppm")) {
    console.log("fetch:last-train — Tokyu skipped: needs macOS with swiftc and pdftoppm");
    return rows;
  }
  const dir = path.join(OUT_DIR, "tokyu");
  await mkdir(dir, { recursive: true });
  const bin = path.join(dir, "tokyu-timetable-ocr");
  const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "tokyu-timetable-ocr.swift");
  if (!existsSync(bin)) {
    const built = spawnSync("swiftc", ["-O", source, "-o", bin], { encoding: "utf8" });
    if (built.status !== 0) throw new Error(`swiftc failed: ${built.stderr}`);
  }
  const list = await cachedGet(path.join(dir, "timetable-list.html.gz"), TOKYU_LIST);
  if (list === null) return rows;
  let failed = 0;
  const seen = new Set<string>();
  for (const link of parseTokyuPdfLinks(list)) {
    if (!wanted.has(link.stationJa) || seen.has(link.href)) continue;
    seen.add(link.href);
    const lineJa = TOKYU_LINES[link.lineCode];
    if (!lineJa) continue;
    const url = new URL(link.href, TOKYU_LIST).toString();
    const base = path.basename(link.href, ".pdf");
    const ocrFile = path.join(dir, `${base}.ocr.json`);
    if (!existsSync(ocrFile)) {
      const pdfFile = path.join(dir, `${base}.pdf`);
      if (!existsSync(pdfFile)) {
        const bytes = await politeFetch(url);
        if (bytes === null) continue;
        await writeFile(pdfFile, bytes);
      }
      const png = path.join(dir, `${base}.png`);
      const prefix = png.replace(/\.png$/, "");
      spawnSync("pdftoppm", ["-r", "150", "-png", "-singlefile", "-f", "1", "-l", "1", pdfFile, prefix]);
      const out = spawnSync(bin, [png], { encoding: "utf8" });
      await rm(png, { force: true });
      await writeFile(ocrFile, out.stdout.trim() || '{"error":"no output"}');
    }
    const last = tokyuLastFromOcr(await readFile(ocrFile, "utf8"));
    if (last === null) {
      failed++;
      continue;
    }
    pushRow(rows, row("東急電鉄", link.stationJa, lineJa, link.directionJa, [last], url));
  }
  console.log(`fetch:last-train — Tokyu: ${String(failed)} PDFs unreadable (no row written)`);
  return rows;
}

const YKM_MASTER = "https://ykm.jcld.jp/YKM_DATA/Route/PRD/master";

async function fetchYurikamome(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "yurikamome");
  const namesJson = await cachedGet(path.join(dir, "station_names.json"), `${YKM_MASTER}/station_names.json`);
  const rows: LastTrainRow[] = [];
  if (namesJson === null) return rows;
  const directions: Record<string, string> = { "0": "新橋方面", "1": "豊洲方面" };
  for (const st of parseYurikamomeStations(namesJson)) {
    if (!wanted.has(st.stationJa)) continue;
    const url = `${YKM_MASTER}/diagrams/${st.id}.json`;
    const json = await cachedGet(path.join(dir, `diagrams-${st.id}.json`), url);
    if (json === null) continue;
    for (const [d, times] of parseYurikamomeTimes(json)) {
      pushRow(rows, row("ゆりかもめ", st.stationJa, "ゆりかもめ", directions[d] ?? d, times, url));
    }
  }
  return rows;
}

async function fetchTsukubaExpress(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "tx");
  const rows: LastTrainRow[] = [];
  for (const [d, directionJa] of [
    ["1", "つくば方面"],
    ["0", "秋葉原方面"],
  ] as const) {
    const url = `https://transfer-train.navitime.biz/api/tx/trains/timetable/weekday/${d}?lang=ja`;
    const json = await cachedGet(path.join(dir, `weekday-${d}.json`), url);
    if (json === null) continue;
    for (const [stationJa, times] of parseTxStops(json)) {
      if (wanted.has(stationJa))
        pushRow(rows, row("首都圏新都市鉄道", stationJa, "つくばエクスプレス", directionJa, times, url));
    }
  }
  return rows;
}

const RINKAI_ORIGIN = "https://www.twr.co.jp";

async function fetchRinkai(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
  const dir = path.join(OUT_DIR, "rinkai");
  const list = await cachedGet(
    path.join(dir, "route.html.gz"),
    `${RINKAI_ORIGIN}/route/tabid/102/Default.aspx`,
  );
  const rows: LastTrainRow[] = [];
  if (list === null) return rows;
  for (const st of parseRinkaiStationPages(list)) {
    if (!wanted.has(st.stationJa)) continue;
    const url = `${RINKAI_ORIGIN}/route/tabid/${st.tabId}/Default.aspx`;
    const html = await cachedGet(path.join(dir, `tabid-${st.tabId}.html.gz`), url);
    if (html === null) continue;
    for (const d of parseRinkaiWeekday(html)) {
      pushRow(rows, row("東京臨海高速鉄道", st.stationJa, "りんかい線", d.directionJa, d.times, url));
    }
  }
  return rows;
}

/** Keio, Odakyu, Seibu, Tokyu, Yurikamome, Tsukuba Express and Rinkai last departures for the stations whose Japanese name is in `wanted`. */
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
