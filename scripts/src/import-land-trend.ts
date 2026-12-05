// Fills locality_land_trend (migration 0050): how the official residential land price
// moved over 1, 5 and 10 years, from the yearly prices on every MLIT 地価公示 point (L01).
//
//   DATABASE_URL=... pnpm import:land-trend [--file data/staged/mlit/l01-26-tokyo.geojson]
//
// L01_074 … L01_105 hold the price for 1995 … 2026 (0 = not surveyed that year). A span is
// skipped for a point when either end is 0. A locality takes the median over the points
// inside it; with fewer than MIN_INSIDE inside, the nearest NEAREST_COUNT points within
// NEAREST_RADIUS_M; otherwise it gets no row. A full reload.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PoolClient } from "pg";

import { classifyLandUseCategory } from "./import-mlit/land-prices.js";
import { parseFeatureCollection, pickProperty, pointGeometryToLonLat } from "./import-mlit/geojson.js";
import type { GeoJSONFeature } from "./import-mlit/geojson.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";

const DEFAULT_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/staged/mlit/l01-26-tokyo.geojson",
);
const FIRST_PRICE_YEAR = 1995;
const FIRST_PRICE_COLUMN = 74; // L01_074
const MIN_INSIDE = 2;
const NEAREST_COUNT = 3;
const NEAREST_RADIUS_M = 1500;
const SOURCE = "MLIT 地価公示 L01";

export interface PointChanges {
  readonly change1y: number | null;
  readonly change5y: number | null;
  readonly change10y: number | null;
}

export interface LandPoint extends PointChanges {
  readonly lon: number;
  readonly lat: number;
}

/** Percent change from `years` before the last entry; null when either price is 0 or missing. */
export function changeOverYears(prices: readonly number[], years: number): number | null {
  const now = prices[prices.length - 1];
  const before = prices[prices.length - 1 - years];
  if (!now || !before || now <= 0 || before <= 0) return null;
  return ((now - before) / before) * 100;
}

export function pointChanges(prices: readonly number[]): PointChanges {
  return {
    change1y: changeOverYears(prices, 1),
    change5y: changeOverYears(prices, 5),
    change10y: changeOverYears(prices, 10),
  };
}

/** Yearly prices 1995 … `year` of one L01 feature; throws when the columns do not line up with the stated year. */
export function yearlyPrices(feature: GeoJSONFeature, index: number): { year: number; prices: number[] } {
  const props = feature.properties ?? {};
  const year = Number(pickProperty(props, ["L01_007"]));
  if (!Number.isInteger(year) || year < FIRST_PRICE_YEAR) throw new Error(`land trend feature #${String(index)}: bad year`);
  const prices: number[] = [];
  for (let y = FIRST_PRICE_YEAR; y <= year; y++) {
    const key = `L01_${String(FIRST_PRICE_COLUMN + y - FIRST_PRICE_YEAR).padStart(3, "0")}`;
    prices.push(Number(props[key] ?? 0));
  }
  if (prices[prices.length - 1] !== Number(props["L01_008"])) {
    throw new Error(`land trend feature #${String(index)}: yearly columns do not end at L01_008, the layout changed`);
  }
  return { year, prices };
}

export function parseLandTrendPoints(features: readonly GeoJSONFeature[]): { points: LandPoint[]; year: number } {
  const points: LandPoint[] = [];
  let year = 0;
  features.forEach((feature, index) => {
    const use = pickProperty(feature.properties ?? {}, ["L01_028"]);
    if (use === undefined || classifyLandUseCategory(String(use)) !== "residential") return;
    const parsed = yearlyPrices(feature, index);
    year = Math.max(year, parsed.year);
    const [lon, lat] = pointGeometryToLonLat(feature.geometry, `land trend feature #${String(index)}`);
    points.push({ lon, lat, ...pointChanges(parsed.prices) });
  });
  return { points, year };
}

export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface Candidate extends PointChanges {
  readonly inside: boolean;
  readonly distanceM: number;
}

export interface LocalityTrend {
  readonly change1y: number | null;
  readonly change5y: number | null;
  readonly change10y: number | null;
  readonly pointCount: number;
  readonly farthestPointM: number;
}

const presentOnly = (values: readonly (number | null)[]): number[] => values.filter((v): v is number => v !== null);

/** Points inside when there are enough, else the nearest few in range; null when nothing usable. */
export function localityTrend(candidates: readonly Candidate[]): LocalityTrend | null {
  const inside = candidates.filter((c) => c.inside);
  const used =
    inside.length >= MIN_INSIDE
      ? inside
      : [...candidates].sort((a, b) => a.distanceM - b.distanceM).filter((c) => c.distanceM <= NEAREST_RADIUS_M).slice(0, NEAREST_COUNT);
  if (used.length === 0) return null;
  const trend = {
    change1y: medianOf(presentOnly(used.map((c) => c.change1y))),
    change5y: medianOf(presentOnly(used.map((c) => c.change5y))),
    change10y: medianOf(presentOnly(used.map((c) => c.change10y))),
    pointCount: used.length,
    farthestPointM: Math.max(...used.map((c) => c.distanceM)),
  };
  return trend.change1y === null && trend.change5y === null && trend.change10y === null ? null : trend;
}

interface CandidateRow {
  locality_id: string;
  inside: boolean;
  distance_m: number;
  change_1y: number | null;
  change_5y: number | null;
  change_10y: number | null;
}

/** Every point within the radius of each locality, with distance to its boundary (0 inside). */
async function candidatesByLocality(client: PoolClient, points: readonly LandPoint[]): Promise<Map<string, Candidate[]>> {
  const { rows } = await client.query<CandidateRow>(
    `WITH p AS (
       SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS geom, c1 AS change_1y, c5 AS change_5y, c10 AS change_10y
       FROM unnest($1::float8[], $2::float8[], $3::float8[], $4::float8[], $5::float8[]) AS t(lon, lat, c1, c5, c10)
     )
     SELECT l.locality_id, ST_Covers(l.geom, p.geom) AS inside,
            ST_Distance(l.geom::geography, p.geom::geography) AS distance_m,
            p.change_1y, p.change_5y, p.change_10y
     FROM localities l
     JOIN p ON ST_DWithin(l.geom::geography, p.geom::geography, $6)`,
    [
      points.map((p) => p.lon),
      points.map((p) => p.lat),
      points.map((p) => p.change1y),
      points.map((p) => p.change5y),
      points.map((p) => p.change10y),
      NEAREST_RADIUS_M,
    ],
  );
  const byLocality = new Map<string, Candidate[]>();
  for (const r of rows) {
    const list = byLocality.get(r.locality_id) ?? [];
    list.push({ inside: r.inside, distanceM: r.distance_m, change1y: r.change_1y, change5y: r.change_5y, change10y: r.change_10y });
    byLocality.set(r.locality_id, list);
  }
  return byLocality;
}

async function runLandTrendImport(client: PoolClient, args: { file: string }): Promise<ImportResult> {
  const { points, year } = parseLandTrendPoints(parseFeatureCollection(await readFile(args.file, "utf8"), "land-trend"));
  if (points.length === 0) throw new Error(`no residential L01 points in ${args.file}`);
  const candidates = await candidatesByLocality(client, points);
  const { rows: all } = await client.query<{ locality_id: string }>("SELECT locality_id FROM localities");
  const out: { id: string; t: LocalityTrend; fallback: boolean }[] = [];
  for (const { locality_id } of all) {
    const list = candidates.get(locality_id) ?? [];
    const t = localityTrend(list);
    if (t) out.push({ id: locality_id, t, fallback: list.filter((c) => c.inside).length < MIN_INSIDE });
  }
  await client.query("DELETE FROM locality_land_trend");
  await client.query(
    `INSERT INTO locality_land_trend (locality_id, change_1y_pct, change_5y_pct, change_10y_pct, point_count, farthest_point_m, source, vintage)
     SELECT t.id, t.a, t.b, t.c, t.d, t.e, $7::text, $8::text
     FROM unnest($1::text[], $2::real[], $3::real[], $4::real[], $5::int[], $6::real[]) AS t(id, a, b, c, d, e)`,
    [
      out.map((o) => o.id),
      out.map((o) => o.t.change1y),
      out.map((o) => o.t.change5y),
      out.map((o) => o.t.change10y),
      out.map((o) => o.t.pointCount),
      out.map((o) => o.t.farthestPointM),
      SOURCE,
      `L01-${String(year)}`,
    ],
  );
  const fallback = out.filter((o) => o.fallback).length;
  console.log(
    `import:land-trend — ${String(out.length)} of ${String(all.length)} localities (${String(out.length - fallback)} from points inside, ${String(fallback)} from nearby points) from ${String(points.length)} residential points`,
  );
  return { rowsImported: out.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:land-trend",
  commandExample: "pnpm import:land-trend",
  parseArgs: (argv) => ({ file: parseFlagValue(argv, "--file") ?? DEFAULT_FILE }),
  source: () => "land-trend",
  run: runLandTrendImport,
});
