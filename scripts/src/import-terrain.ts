// Fills locality_terrain (migration 0036): slope and elevation per locality from the
// GSI 5 m elevation tiles downloaded by `pnpm fetch:dem`.
//
//   DATABASE_URL=... pnpm import:terrain
//
// Sample points lie on a grid SAMPLE_STEP_PX pixels apart (about 12 m) inside each
// polygon. Slope at a point is Horn's method over SLOPE_STEP_PX pixels (about 8 m):
// the 5 m grid is fine enough that a single-pixel difference would read lidar noise,
// and coarse enough that a garden terrace still registers. Points with any
// missing neighbour (water, off the survey) are skipped. A locality needs at least
// MIN_SAMPLES valid points, otherwise it gets no row and the app shows nothing.
import { readFile } from "node:fs/promises";

import type { PoolClient } from "pg";

import { demTilePath } from "./fetch-dem.js";
import { runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";
import {
  decodeDemTile,
  DEM_ZOOM,
  hornSlopePct,
  lonLatToPixel,
  pixelMetres,
  pixelToLonLat,
  pointInRings,
  quantileSorted,
  TILE_SIZE,
} from "./terrain/dem.js";

const SAMPLE_STEP_PX = 3;
const SLOPE_STEP_PX = 2;
const MIN_SAMPLES = 20;
const TILE_CACHE_MAX = 400;
const SOURCE = "GSI 標高タイル dem5a_png (5 m)";
const VINTAGE = "dem5a";

type Ring = readonly (readonly number[])[];
interface LocalityRow {
  locality_id: string;
  geojson: string;
}

export class DemReader {
  private readonly cache = new Map<string, Float32Array | null>();

  async preload(tx: number, ty: number): Promise<Float32Array | null> {
    const key = `${String(tx)}/${String(ty)}`;
    if (this.cache.has(key)) {
      const hit = this.cache.get(key)!;
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    let tile: Float32Array | null = null;
    try {
      const buf = await readFile(demTilePath(tx, ty));
      if (buf.length > 0) tile = decodeDemTile(buf);
    } catch {
      tile = null;
    }
    this.cache.set(key, tile);
    if (this.cache.size > TILE_CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    return tile;
  }

  /** Loads every tile a pixel box touches, so `elevation` can stay synchronous. */
  async load(x0: number, y0: number, x1: number, y1: number): Promise<void> {
    for (let tx = Math.floor(x0 / TILE_SIZE); tx <= Math.floor(x1 / TILE_SIZE); tx++) {
      for (let ty = Math.floor(y0 / TILE_SIZE); ty <= Math.floor(y1 / TILE_SIZE); ty++) await this.preload(tx, ty);
    }
  }

  elevation = (px: number, py: number): number => {
    const tx = Math.floor(px / TILE_SIZE);
    const ty = Math.floor(py / TILE_SIZE);
    const tile = this.cache.get(`${String(tx)}/${String(ty)}`);
    if (!tile) return Number.NaN;
    return tile[(py - ty * TILE_SIZE) * TILE_SIZE + (px - tx * TILE_SIZE)]!;
  };
}

export interface TerrainStats {
  readonly slopeMedianPct: number;
  readonly slopeP90Pct: number;
  readonly elevationMedianM: number;
  readonly reliefM: number;
  readonly samples: number;
}

/** Slope and elevation statistics over the grid points inside a (multi)polygon. */
export async function terrainOfPolygons(
  polygons: readonly (readonly Ring[])[],
  dem: DemReader,
): Promise<TerrainStats | null> {
  const slopes: number[] = [];
  const elevations: number[] = [];
  for (const rings of polygons) {
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [lon, lat] of rings[0]!) {
      west = Math.min(west, lon!); east = Math.max(east, lon!);
      south = Math.min(south, lat!); north = Math.max(north, lat!);
    }
    const a = lonLatToPixel(west, north);
    const b = lonLatToPixel(east, south);
    const pad = SLOPE_STEP_PX + 1;
    await dem.load(Math.floor(a.x) - pad, Math.floor(a.y) - pad, Math.ceil(b.x) + pad, Math.ceil(b.y) + pad);
    for (let py = Math.ceil(a.y / SAMPLE_STEP_PX) * SAMPLE_STEP_PX; py <= b.y; py += SAMPLE_STEP_PX) {
      for (let px = Math.ceil(a.x / SAMPLE_STEP_PX) * SAMPLE_STEP_PX; px <= b.x; px += SAMPLE_STEP_PX) {
        const { lon, lat } = pixelToLonLat(px + 0.5, py + 0.5, DEM_ZOOM);
        if (!pointInRings(lon, lat, rings)) continue;
        const slope = hornSlopePct(dem.elevation, px, py, SLOPE_STEP_PX, pixelMetres(lat));
        const z = dem.elevation(px, py);
        if (!Number.isFinite(slope) || !Number.isFinite(z)) continue;
        slopes.push(slope);
        elevations.push(z);
      }
    }
  }
  if (slopes.length < MIN_SAMPLES) return null;
  slopes.sort((p, q) => p - q);
  elevations.sort((p, q) => p - q);
  return {
    slopeMedianPct: quantileSorted(slopes, 0.5),
    slopeP90Pct: quantileSorted(slopes, 0.9),
    elevationMedianM: quantileSorted(elevations, 0.5),
    reliefM: quantileSorted(elevations, 0.9) - quantileSorted(elevations, 0.1),
    samples: slopes.length,
  };
}

function polygonsOf(geojson: string): Ring[][] {
  const g = JSON.parse(geojson) as { type: string; coordinates: unknown };
  if (g.type === "Polygon") return [g.coordinates as Ring[]];
  if (g.type === "MultiPolygon") return g.coordinates as Ring[][];
  return [];
}

async function runTerrainImport(client: PoolClient): Promise<ImportResult> {
  const { rows } = await client.query<LocalityRow>(
    // Order west to east, north to south so neighbouring localities reuse cached tiles.
    `SELECT locality_id, ST_AsGeoJSON(geom, 6) AS geojson FROM localities
     ORDER BY floor(ST_X(centroid) * 60), ST_Y(centroid) DESC`,
  );
  const dem = new DemReader();
  const out: { id: string; t: TerrainStats }[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const t = await terrainOfPolygons(polygonsOf(row.geojson), dem);
    if (t) out.push({ id: row.locality_id, t });
    else skipped.push(row.locality_id);
  }
  await client.query("DELETE FROM locality_terrain");
  await client.query(
    `INSERT INTO locality_terrain (locality_id, slope_median_pct, slope_p90_pct, elevation_median_m, relief_m, sample_count, source, vintage)
     SELECT * FROM unnest($1::text[], $2::real[], $3::real[], $4::real[], $5::real[], $6::int[]) AS t(id, a, b, c, d, e),
       LATERAL (SELECT $7::text, $8::text) AS s`,
    [
      out.map((o) => o.id),
      out.map((o) => o.t.slopeMedianPct),
      out.map((o) => o.t.slopeP90Pct),
      out.map((o) => o.t.elevationMedianM),
      out.map((o) => o.t.reliefM),
      out.map((o) => o.t.samples),
      SOURCE,
      VINTAGE,
    ],
  );
  console.log(`import:terrain — ${String(out.length)} of ${String(rows.length)} localities (${String(skipped.length)} with too few elevation points)`);
  return { rowsImported: out.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:terrain",
  commandExample: "pnpm import:terrain",
  parseArgs: () => ({}),
  source: () => "terrain",
  run: runTerrainImport,
});
