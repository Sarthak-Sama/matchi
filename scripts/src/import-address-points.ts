// Block and town points for the 23 wards, from MLIT's 位置参照情報 download service
// (https://nlftp.mlit.go.jp/isj/), used to place a home from its written address.
//
// Licence: 位置参照情報利用約款 (https://nlftp.mlit.go.jp/isj/agreement.html, revised
// 2013-02-07), read 2026-12-27. Free to use. Anything made from the data must credit
// the source, with its year and file name, and say who processed it:
//
//   出典: 街区レベル位置参照情報 国土交通省（2025年, 24.0a, 13_2025.csv）
//   出典: 大字・町丁目位置参照情報 国土交通省（2025年, 19.0b, 13_2025.csv）
//   加工: Matchi
//
// The data may not be used for surveying or certification, and MLIT does not
// guarantee it. The two files are downloaded once into data/address-points/ (ignored
// by git) and read from there afterwards.

import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { DEFAULT_WRITE_CHUNK, inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import { isZip, writeFileAtomically } from "./lib/download.js";
import type { ImportResult } from "./lib/import-run.js";

const BASE_URL = "https://nlftp.mlit.go.jp/isj/dls/data";
const BLOCK_VERSION = "24.0a";
const TOWN_VERSION = "19.0b";
const PUBLISHED = new Date("2026-03-19T00:00:00Z");
const DELETED = "3";

interface Point {
  lat: number;
  lon: number;
}

export interface AddressPoint extends Point {
  key: string;
  precision: "block" | "town";
  vintage: string;
}

type Row = Record<string, string>;

const KANJI = "一二三四五六七八九";

// 丁目 numbers only, which never reach 100.
function chomeNumber(kanji: string): number {
  const [tens, ones] = kanji.includes("十") ? kanji.split("十") : [undefined, kanji];
  const ten = tens === undefined ? 0 : (tens ? KANJI.indexOf(tens) + 1 : 1) * 10;
  return ten + (ones ? KANJI.indexOf(ones) + 1 : 0);
}

// "13113|恵比寿|2" for 恵比寿二丁目, "13106|蔵前|" for a town with no chome given.
function chomeKey(wardCode: string, name: string): { town: string; chome: string } {
  const match = /^(.+?)([一二三四五六七八九十]+)丁目$/u.exec(name);
  const town = `${wardCode}|${match?.[1] ?? name}`;
  return { town, chome: match ? String(chomeNumber(match[2]!)) : "" };
}

function mean(points: readonly Point[]): Point {
  return {
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    lon: points.reduce((sum, p) => sum + p.lon, 0) / points.length,
  };
}

function add<T>(groups: Map<string, T[]>, key: string, value: T): void {
  const group = groups.get(key);
  if (group) group.push(value);
  else groups.set(key, [value]);
}

// Town rows name their ward's code; block rows only name the ward, so the codes come from them.
export function addressPoints(townRows: readonly Row[], blockRows: readonly Row[]): AddressPoint[] {
  const wards = new Map<string, string>();
  const chomes = new Map<string, Point[]>();
  const towns = new Map<string, Point[]>();
  for (const row of townRows) {
    const code = row["市区町村コード"] ?? "";
    const ward = row["市区町村名"] ?? "";
    if (!ward.endsWith("区")) continue;
    wards.set(ward, code);
    const { town, chome } = chomeKey(code, row["大字町丁目名"] ?? "");
    const point = { lat: Number(row["緯度"]), lon: Number(row["経度"]) };
    add(chomes, `${town}|${chome}|`, point);
    add(towns, `${town}||`, point);
  }

  // One block may have several points. The one marked as standing for it wins.
  const blocks = new Map<string, (Point & { main: boolean })[]>();
  for (const row of blockRows) {
    const code = wards.get(row["市区町村名"] ?? "");
    if (!code || row["更新後履歴フラグ"] === DELETED) continue;
    const { town, chome } = chomeKey(code, row["大字・丁目名"] ?? "");
    add(blocks, `${town}|${chome}|${row["街区符号・地番"] ?? ""}`, {
      lat: Number(row["緯度"]),
      lon: Number(row["経度"]),
      main: row["代表フラグ"] === "1",
    });
  }

  const points: AddressPoint[] = [];
  for (const [key, all] of blocks) {
    const main = all.filter((p) => p.main);
    points.push({
      key,
      ...mean(main.length > 0 ? main : all),
      precision: "block",
      vintage: `2025 ${BLOCK_VERSION}`,
    });
  }
  // A town without chome has the same key in both groups.
  for (const [key, group] of new Map([...towns, ...chomes])) {
    points.push({ key, ...mean(group), precision: "town", vintage: `2025 ${TOWN_VERSION}` });
  }
  return points;
}

async function download(dir: string, version: string): Promise<string> {
  const file = path.join(dir, `13000-${version}.zip`);
  if (await stat(file).catch(() => null)) return file;
  const url = `${BASE_URL}/${version}/13000-${version}.zip`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!isZip(bytes)) throw new Error(`${url} did not answer with a zip file`);
  await mkdir(dir, { recursive: true });
  await writeFileAtomically(file, bytes);
  await sleep(3000);
  return file;
}

function readRows(zip: string): Row[] {
  const bytes = execFileSync("unzip", ["-p", zip, "*13_2025.csv"], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return parseCsvRecords(new TextDecoder("shift_jis").decode(bytes));
}

async function runAddressPointImport(
  client: PoolClient,
  args: { dir: string },
): Promise<ImportResult> {
  const townZip = await download(args.dir, TOWN_VERSION);
  const blockZip = await download(args.dir, BLOCK_VERSION);
  const points = addressPoints(readRows(townZip), readRows(blockZip));
  const blocks = points.filter((p) => p.precision === "block").length;
  const wards = new Set(points.map((p) => p.key.slice(0, 5))).size;
  if (wards !== 23 || blocks < 80_000)
    throw new Error(`Refusing to load ${blocks} blocks in ${wards} wards: the files look wrong`);

  await client.query("DELETE FROM public.address_points");
  await inChunks(points, DEFAULT_WRITE_CHUNK * 10, async (chunk) => {
    await client.query(
      `INSERT INTO public.address_points (key, point, precision, vintage)
       SELECT key, ST_SetSRID(ST_MakePoint(lon, lat), 4326), precision, vintage
       FROM unnest($1::text[], $2::float8[], $3::float8[], $4::text[], $5::text[])
         AS t(key, lon, lat, precision, vintage)`,
      [
        chunk.map((p) => p.key),
        chunk.map((p) => p.lon),
        chunk.map((p) => p.lat),
        chunk.map((p) => p.precision),
        chunk.map((p) => p.vintage),
      ],
    );
  });
  console.log(`import:address-points — ${blocks} blocks, ${points.length - blocks} towns`);
  return { rowsImported: points.length, sourceUpdatedAt: PUBLISHED };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:address-points",
  commandExample: "pnpm import:address-points",
  parseArgs: (argv) => ({
    dir: parseFlagValue(argv, "--dir") ?? path.join(DATA_DIR, "address-points"),
  }),
  source: () => "mlit-address-points",
  run: runAddressPointImport,
});
