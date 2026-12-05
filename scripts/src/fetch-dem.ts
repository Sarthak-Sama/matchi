// Downloads the GSI 5 m elevation tiles (標高タイル dem5a_png, zoom 15) that cover
// the locality polygons into data/raw/gsi-dem/ (git-ignored), for `pnpm import:terrain`.
//
//   DATABASE_URL=... pnpm fetch:dem
//
// A tile already on disk is not requested again. A tile GSI does not serve (sea,
// outside the 5 m survey) is recorded as an empty file so it is not asked for again.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createPool } from "./lib/db.js";
import { DEM_ZOOM, lonLatToPixel, tileUrl, TILE_SIZE } from "./terrain/dem.js";

export const DEM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/raw/gsi-dem");
const CONCURRENCY = 6;
// Slope reads neighbours a few pixels away, so each polygon's tile range is padded.
const PAD_PX = 8;

export function demTilePath(x: number, y: number): string {
  return path.join(DEM_DIR, String(DEM_ZOOM), String(x), `${String(y)}.png`);
}

/** Tiles (as "x/y") that a bbox of lon/lat degrees touches, padded by PAD_PX. */
export function tilesForBbox(west: number, south: number, east: number, north: number): [number, number][] {
  const a = lonLatToPixel(west, north);
  const b = lonLatToPixel(east, south);
  const x0 = Math.floor((a.x - PAD_PX) / TILE_SIZE);
  const x1 = Math.floor((b.x + PAD_PX) / TILE_SIZE);
  const y0 = Math.floor((a.y - PAD_PX) / TILE_SIZE);
  const y1 = Math.floor((b.y + PAD_PX) / TILE_SIZE);
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

async function download(x: number, y: number): Promise<"ok" | "missing"> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(tileUrl(x, y));
      await mkdir(path.dirname(demTilePath(x, y)), { recursive: true });
      if (res.status === 404) {
        await writeFile(demTilePath(x, y), new Uint8Array());
        return "missing";
      }
      if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
      await writeFile(demTilePath(x, y), new Uint8Array(await res.arrayBuffer()));
      return "ok";
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function main(): Promise<void> {
  const pool = createPool();
  try {
    const { rows } = await pool.query<{ w: number; s: number; e: number; n: number }>(
      `SELECT ST_XMin(geom) AS w, ST_YMin(geom) AS s, ST_XMax(geom) AS e, ST_YMax(geom) AS n FROM localities`,
    );
    const wanted = new Map<string, [number, number]>();
    for (const r of rows) for (const t of tilesForBbox(r.w, r.s, r.e, r.n)) wanted.set(`${String(t[0])}/${String(t[1])}`, t);
    const todo = [...wanted.values()].filter(([x, y]) => !existsSync(demTilePath(x, y)));
    console.log(`fetch:dem — ${String(wanted.size)} tiles needed, ${String(todo.length)} to download`);
    let ok = 0;
    let missing = 0;
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const t = todo[next++];
        if (t === undefined) return;
        if ((await download(t[0], t[1])) === "ok") ok++;
        else missing++;
        if ((ok + missing) % 200 === 0) console.log(`fetch:dem — ${String(ok + missing)} / ${String(todo.length)}`);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    console.log(`fetch:dem — done: ${String(ok)} downloaded, ${String(missing)} not served by GSI`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
