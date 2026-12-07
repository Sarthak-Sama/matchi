// Fills locality_terrain: slope and elevation per locality from the GSI elevation tiles that
// `pnpm fetch:dem` downloads. A locality with fewer than MIN_SAMPLES valid points gets no row.
import { median, quantile } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";
import {
  DEM_ZOOM,
  DemReader,
  hornSlopePct,
  lonLatToPixel,
  pixelMetres,
  pixelToLonLat,
  pointInRings,
} from "./terrain/dem.js";

const SAMPLE_STEP_PX = 3;
// A one-pixel difference on the 5 m grid would read lidar noise, so slope spans 2 px (about 8 m).
const SLOPE_STEP_PX = 2;
const MIN_SAMPLES = 20;
const SOURCE = "GSI 標高タイル dem5a_png (5 m)";
const VINTAGE = "dem5a";

type Ring = readonly (readonly [number, number])[];
type Polygon = readonly Ring[];

type Geometry =
  { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };

interface LocalityRow {
  locality_id: string;
  geojson: string;
}

export interface TerrainStats {
  readonly slopeMedianPct: number;
  readonly slopeP90Pct: number;
  readonly elevationMedianM: number;
  readonly reliefM: number;
  readonly samples: number;
}

function ringBounds(ring: Ring): { west: number; south: number; east: number; north: number } {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of ring) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west, south, east, north };
}

/** Slope and elevation statistics over the grid points inside a (multi)polygon. */
export async function terrainOfPolygons(
  polygons: readonly Polygon[],
  dem: DemReader,
): Promise<TerrainStats | null> {
  const slopes: number[] = [];
  const elevations: number[] = [];
  const elevationAt = (px: number, py: number): number => dem.elevation(px, py);
  for (const rings of polygons) {
    const [exterior] = rings;
    if (!exterior) continue;
    const { west, south, east, north } = ringBounds(exterior);
    const topLeft = lonLatToPixel(west, north);
    const bottomRight = lonLatToPixel(east, south);
    const pad = SLOPE_STEP_PX + 1;
    await dem.load(
      Math.floor(topLeft.x) - pad,
      Math.floor(topLeft.y) - pad,
      Math.ceil(bottomRight.x) + pad,
      Math.ceil(bottomRight.y) + pad,
    );
    const firstY = Math.ceil(topLeft.y / SAMPLE_STEP_PX) * SAMPLE_STEP_PX;
    const firstX = Math.ceil(topLeft.x / SAMPLE_STEP_PX) * SAMPLE_STEP_PX;
    for (let py = firstY; py <= bottomRight.y; py += SAMPLE_STEP_PX) {
      for (let px = firstX; px <= bottomRight.x; px += SAMPLE_STEP_PX) {
        const { lon, lat } = pixelToLonLat(px + 0.5, py + 0.5, DEM_ZOOM);
        if (!pointInRings(lon, lat, rings)) continue;
        const slope = hornSlopePct(elevationAt, px, py, SLOPE_STEP_PX, pixelMetres(lat));
        const elevation = dem.elevation(px, py);
        if (!Number.isFinite(slope) || !Number.isFinite(elevation)) continue;
        slopes.push(slope);
        elevations.push(elevation);
      }
    }
  }
  if (slopes.length < MIN_SAMPLES) return null;
  return {
    slopeMedianPct: median(slopes),
    slopeP90Pct: quantile(slopes, 0.9),
    elevationMedianM: median(elevations),
    reliefM: quantile(elevations, 0.9) - quantile(elevations, 0.1),
    samples: slopes.length,
  };
}

function polygonsOf(geojson: string): Polygon[] {
  const geometry = JSON.parse(geojson) as Geometry;
  switch (geometry.type) {
    case "Polygon":
      return [geometry.coordinates];
    case "MultiPolygon":
      return geometry.coordinates;
    default:
      return [];
  }
}

async function runTerrainImport(client: PoolClient): Promise<ImportResult> {
  // West to east, north to south, so neighbouring localities reuse cached tiles.
  const { rows } = await client.query<LocalityRow>(
    `SELECT locality_id, ST_AsGeoJSON(geom, 6) AS geojson FROM localities
     ORDER BY floor(ST_X(centroid) * 60), ST_Y(centroid) DESC`,
  );
  const dem = new DemReader();
  const out: { id: string; t: TerrainStats }[] = [];
  for (const row of rows) {
    const t = await terrainOfPolygons(polygonsOf(row.geojson), dem);
    if (t) out.push({ id: row.locality_id, t });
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
  console.log(
    `import:terrain — ${String(out.length)} of ${String(rows.length)} localities (${String(rows.length - out.length)} with too few elevation points)`,
  );
  return { rowsImported: out.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:terrain",
  commandExample: "pnpm import:terrain",
  parseArgs: () => ({}),
  source: () => "terrain",
  run: runTerrainImport,
});
