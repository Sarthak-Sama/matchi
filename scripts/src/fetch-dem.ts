// Downloads the GSI 5 m elevation tiles (zoom 15) that cover the locality polygons into
// data/raw/gsi-dem/, for `pnpm import:terrain`. A tile GSI does not serve (sea, outside the
// survey) is recorded as an empty file so it is not asked for again.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Pool } from "pg";

import { runIfMain } from "./lib/cli.js";
import { withPool } from "./lib/db.js";
import { fetchWithRetry, mapWithConcurrency } from "./lib/http.js";
import { demTilePath, lonLatToPixel, tileUrl, TILE_SIZE } from "./terrain/dem.js";

const CONCURRENCY = 6;
const DOWNLOAD_ATTEMPTS = 4;
const RETRY_GAP_MS = 1000;
// Slope reads neighbours a few pixels away, so each polygon's tile range is padded.
const PAD_PX = 8;

interface Tile {
  readonly x: number;
  readonly y: number;
}

/** Tiles that a bbox of lon/lat degrees touches, padded by PAD_PX. */
export function tilesForBbox(west: number, south: number, east: number, north: number): Tile[] {
  const topLeft = lonLatToPixel(west, north);
  const bottomRight = lonLatToPixel(east, south);
  const firstX = Math.floor((topLeft.x - PAD_PX) / TILE_SIZE);
  const lastX = Math.floor((bottomRight.x + PAD_PX) / TILE_SIZE);
  const firstY = Math.floor((topLeft.y - PAD_PX) / TILE_SIZE);
  const lastY = Math.floor((bottomRight.y + PAD_PX) / TILE_SIZE);
  const tiles: Tile[] = [];
  for (let x = firstX; x <= lastX; x++) {
    for (let y = firstY; y <= lastY; y++) tiles.push({ x, y });
  }
  return tiles;
}

/** Downloads one tile and returns false when GSI does not serve it. */
async function download({ x, y }: Tile): Promise<boolean> {
  const file = demTilePath(x, y);
  const bytes = await fetchWithRetry(tileUrl(x, y), {
    attempts: DOWNLOAD_ATTEMPTS,
    gapMs: RETRY_GAP_MS,
  });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes ?? new Uint8Array());
  return bytes !== null;
}

async function neededTiles(pool: Pool): Promise<Map<string, Tile>> {
  const { rows } = await pool.query<{ w: number; s: number; e: number; n: number }>(
    `SELECT ST_XMin(geom) AS w, ST_YMin(geom) AS s, ST_XMax(geom) AS e, ST_YMax(geom) AS n FROM localities`,
  );
  const needed = new Map<string, Tile>();
  for (const row of rows) {
    for (const tile of tilesForBbox(row.w, row.s, row.e, row.n)) {
      needed.set(`${String(tile.x)}/${String(tile.y)}`, tile);
    }
  }
  return needed;
}

async function main(): Promise<void> {
  const needed = await withPool(neededTiles);
  const todo = [...needed.values()].filter((tile) => !existsSync(demTilePath(tile.x, tile.y)));
  console.log(
    `fetch:dem — ${String(needed.size)} tiles needed, ${String(todo.length)} to download`,
  );

  let downloaded = 0;
  let notServed = 0;
  await mapWithConcurrency(todo, CONCURRENCY, async (tile) => {
    if (await download(tile)) downloaded++;
    else notServed++;
    const done = downloaded + notServed;
    if (done % 200 === 0) console.log(`fetch:dem — ${String(done)} / ${String(todo.length)}`);
  });
  console.log(
    `fetch:dem — done: ${String(downloaded)} downloaded, ${String(notServed)} not served by GSI`,
  );
}

runIfMain(import.meta.url, main);
