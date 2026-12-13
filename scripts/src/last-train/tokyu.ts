import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  cachedPage,
  parseJson,
  politeGet,
  RAW_LAST_TRAIN_DIR,
  stripTags,
  type LastTrainRow,
} from "./common.js";
import { addRow, GAP_MS, pad2 } from "./private-rows.js";

const TOKYU_LIST = "https://www.tokyu.co.jp/railway/timetable/";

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

function hasTool(name: string): boolean {
  return spawnSync("which", [name]).status === 0;
}

function buildOcrBinary(dir: string): string {
  const binary = path.join(dir, "tokyu-timetable-ocr");
  if (existsSync(binary)) return binary;
  const source = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "tokyu-timetable-ocr.swift",
  );
  const built = spawnSync("swiftc", ["-O", source, "-o", binary], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(`swiftc failed: ${built.stderr}`);
  return binary;
}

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

export async function fetchTokyu(wanted: ReadonlySet<string>): Promise<LastTrainRow[]> {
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
