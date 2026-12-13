import path from "node:path";

import { cachedPage, RAW_LAST_TRAIN_DIR, type LastTrainRow } from "./common.js";
import { addRow, GAP_MS, pad2 } from "./private-rows.js";

const ODAKYU_LIST = "https://www.odakyu.jp/station/";
const ODAKYU_PAGE = "https://transfer.navitime.biz/odakyu-transit/smart/diagram/Search";

const ODAKYU_LINES: Record<string, string> = {
  "00000686": "小田原線",
  "00000685": "江ノ島線",
  "00000688": "多摩線",
};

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

export async function fetchOdakyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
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
