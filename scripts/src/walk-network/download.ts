// Downloads the pedestrian street network of the 23 wards from Overpass into data/raw/osm-walk/.
// The area is split into tiles because one request for every street of Tokyo times out on the
// public instance. A tile whose file exists is not requested again.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { TOKYO_23_WARDS_BBOX } from "@tokyo/shared";

import { runIfMain } from "../lib/cli.js";
import { retrying, sleep } from "../lib/http.js";
import { downloadOverpass } from "../import-osm/download.js";
import { WALK_DIR } from "./graph.js";

// A sample near the ward border still needs the streets beyond it.
const MARGIN_DEG = 0.012;
const TILE_ROWS = 3;
const TILE_COLS = 4;
const DOWNLOAD_ATTEMPTS = 5;
const RETRY_GAP_MS = 30_000;
const PAUSE_BETWEEN_TILES_MS = 5_000;

// Trunk roads stay: in Tokyo they carry pavements, and the expressways are tagged motorway.
const WALKABLE_HIGHWAY =
  "^(primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|trunk|trunk_link|" +
  "unclassified|residential|living_street|service|pedestrian|footway|path|steps|track|corridor)$";

export interface TileBbox {
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

export function walkTiles(): TileBbox[] {
  const bounds = TOKYO_23_WARDS_BBOX;
  const south = bounds.south - MARGIN_DEG;
  const north = bounds.north + MARGIN_DEG;
  const west = bounds.west - MARGIN_DEG;
  const east = bounds.east + MARGIN_DEG;
  const tileHeight = (north - south) / TILE_ROWS;
  const tileWidth = (east - west) / TILE_COLS;
  const tiles: TileBbox[] = [];
  for (let row = 0; row < TILE_ROWS; row++) {
    for (let col = 0; col < TILE_COLS; col++) {
      tiles.push({
        south: south + row * tileHeight,
        north: south + (row + 1) * tileHeight,
        west: west + col * tileWidth,
        east: west + (col + 1) * tileWidth,
      });
    }
  }
  return tiles;
}

export function buildWalkQuery(tile: TileBbox): string {
  const bb = [tile.south, tile.west, tile.north, tile.east].map((v) => v.toFixed(5)).join(",");
  return [
    "[out:json][timeout:300];",
    "(",
    `  way["highway"~"${WALKABLE_HIGHWAY}"]["foot"!="no"]["access"!~"^(private|no)$"]["indoor"!="yes"](${bb});`,
    `  way["highway"="cycleway"]["foot"~"^(yes|designated|permissive)$"](${bb});`,
    ");",
    "out geom;",
  ].join("\n");
}

async function main(): Promise<void> {
  await mkdir(WALK_DIR, { recursive: true });
  const tiles = walkTiles();
  let bytes = 0;
  for (const [i, tile] of tiles.entries()) {
    const label = `tile ${String(i + 1)}/${String(tiles.length)}`;
    const file = path.join(WALK_DIR, `tile-${String(i).padStart(2, "0")}.json`);
    if (existsSync(file)) {
      console.log(`${label}: cached`);
      continue;
    }
    const startedAt = Date.now();
    const text = await retrying(() => downloadOverpass(buildWalkQuery(tile)), {
      attempts: DOWNLOAD_ATTEMPTS,
      gapMs: RETRY_GAP_MS,
      onFailure: (err, attempt) =>
        console.warn(`${label} attempt ${String(attempt)} failed: ${String(err)}`),
    });
    await writeFile(file, text);
    bytes += text.length;
    console.log(
      `${label}: ${(text.length / 1e6).toFixed(1)} MB in ${String(Date.now() - startedAt)} ms`,
    );
    await sleep(PAUSE_BETWEEN_TILES_MS);
  }
  console.log(`downloaded ${(bytes / 1e6).toFixed(1)} MB this run into ${WALK_DIR}`);
}

runIfMain(import.meta.url, main);
