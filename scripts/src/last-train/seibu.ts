import path from "node:path";

import { cachedPage, RAW_LAST_TRAIN_DIR, type LastTrainRow } from "./common.js";
import { addRow, GAP_MS, pad2 } from "./private-rows.js";

const SEIBU_JS = "https://seibu.ekitan.com/build/assets/time1.js";
const SEIBU_PAGE = "https://seibu.ekitan.com/norikae/timetable/station";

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

export async function fetchSeibu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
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
