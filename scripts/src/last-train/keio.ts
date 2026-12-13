import path from "node:path";

import { cachedPage, parseJson, RAW_LAST_TRAIN_DIR, type LastTrainRow } from "./common.js";
import { addRow, GAP_MS } from "./private-rows.js";

const KEIO_LIST = "https://www.keio.co.jp/train/station/";
const KEIO_API = "https://transfer-train.navitime.biz/api/keio";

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

/** `is_departure` only marks trains that start at the station (through trains are false), so it is not a filter. */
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

export async function fetchKeio(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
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
