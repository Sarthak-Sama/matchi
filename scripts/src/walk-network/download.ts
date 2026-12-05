// Downloads the pedestrian street network of the 23 wards from Overpass into
// data/raw/osm-walk/ (git-ignored). The area is split into tiles because one
// request for every street of Tokyo times out on the public instance. Tiles are
// cached: a tile whose file exists is not requested again.
//
//   pnpm walk:download
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TOKYO_23_WARDS_BBOX } from "@tokyo/shared";

import { downloadOverpass } from "../import-osm/download.js";

export const WALK_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../data/raw/osm-walk",
);

// A sample near the ward border still needs the streets beyond it (800 m).
const MARGIN_DEG = 0.012;
const TILE_ROWS = 3;
const TILE_COLS = 4;

// Streets a person walks on. Motorways are excluded, and so is anything tagged
// foot=no or closed to the public. Trunk roads stay: in Tokyo they carry
// pavements (national routes), and the expressways are tagged motorway. Cycleways
// count only where walking is allowed.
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
  const b = TOKYO_23_WARDS_BBOX;
  const south = b.south - MARGIN_DEG;
  const north = b.north + MARGIN_DEG;
  const west = b.west - MARGIN_DEG;
  const east = b.east + MARGIN_DEG;
  const dLat = (north - south) / TILE_ROWS;
  const dLon = (east - west) / TILE_COLS;
  const tiles: TileBbox[] = [];
  for (let r = 0; r < TILE_ROWS; r++) {
    for (let c = 0; c < TILE_COLS; c++) {
      tiles.push({
        south: south + r * dLat,
        north: south + (r + 1) * dLat,
        west: west + c * dLon,
        east: west + (c + 1) * dLon,
      });
    }
  }
  return tiles;
}

export function buildWalkQuery(t: TileBbox): string {
  const bb = `${t.south.toFixed(5)},${t.west.toFixed(5)},${t.north.toFixed(5)},${t.east.toFixed(5)}`;
  return [
    "[out:json][timeout:300];",
    "(",
    `  way["highway"~"${WALKABLE_HIGHWAY}"]["foot"!="no"]["access"!~"^(private|no)$"]["indoor"!="yes"](${bb});`,
    `  way["highway"="cycleway"]["foot"~"^(yes|designated|permissive)$"](${bb});`,
    ");",
    "out geom;",
  ].join("\n");
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).size > 0;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  await mkdir(WALK_DIR, { recursive: true });
  const tiles = walkTiles();
  let bytes = 0;
  for (const [i, tile] of tiles.entries()) {
    const file = path.join(WALK_DIR, `tile-${String(i).padStart(2, "0")}.json`);
    if (await exists(file)) {
      console.log(`tile ${String(i + 1)}/${String(tiles.length)}: cached`);
      continue;
    }
    let done = false;
    for (let attempt = 1; attempt <= 5 && !done; attempt++) {
      try {
        const t0 = Date.now();
        const text = await downloadOverpass(buildWalkQuery(tile));
        await writeFile(file, text);
        bytes += text.length;
        console.log(
          `tile ${String(i + 1)}/${String(tiles.length)}: ${(text.length / 1e6).toFixed(1)} MB in ${String(Date.now() - t0)} ms`,
        );
        done = true;
      } catch (err) {
        console.warn(`tile ${String(i + 1)} attempt ${String(attempt)} failed: ${String(err)}`);
        await sleep(30_000 * attempt);
      }
    }
    if (!done) throw new Error(`walk:download: tile ${String(i)} failed after 5 attempts`);
    await sleep(5_000);
  }
  console.log(`downloaded ${(bytes / 1e6).toFixed(1)} MB this run into ${WALK_DIR}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
