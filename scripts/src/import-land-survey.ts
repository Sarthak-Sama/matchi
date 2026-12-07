// Loads the prefectural land survey (都道府県地価調査, MLIT 国土数値情報 L02) into land_prices next
// to the posted-price L01 points, so more localities have a price point nearby. Points are kept
// under source 'mlit-l02', so `import:mlit` leaves them alone and a re-run replaces only its own rows.
// Attribute names are those of the real Tokyo file: L02_001 is the use code ("000" = residential),
// L02_005 the survey year and L02_006 the price per m2 (L02_004 is a serial number, not a date).
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";

import { parseFeatureCollection, pointGeometryToLonLat, pointWKT } from "./import-mlit/geojson.js";
import type { GeoJSONFeature } from "./import-mlit/geojson.js";
import { DEFAULT_WRITE_CHUNK, inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

export const LAND_SURVEY_SOURCE = "mlit-l02";

const RESIDENTIAL_USE_CODE = "000";

export interface LandSurveyPoint {
  readonly priceYenPerSqm: number;
  readonly year: number;
  readonly lon: number;
  readonly lat: number;
}

export interface ParsedLandSurvey {
  readonly residential: readonly LandSurveyPoint[];
  readonly skippedOtherUse: number;
}

function parsePrice(raw: string, context: string): number {
  const price = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`${context}: price must be a positive number, got ${raw}`);
  }
  return price;
}

function parseYear(raw: string, context: string): number {
  const match = /^(\d{4})/.exec(raw.trim());
  if (!match?.[1]) throw new Error(`${context}: cannot read a year from ${raw}`);
  return Number(match[1]);
}

function parseFeature(feature: GeoJSONFeature, index: number): LandSurveyPoint | null {
  const context = `land-survey feature #${String(index)}`;
  const properties = feature.properties ?? {};
  expectColumns(properties, ["L02_001", "L02_005", "L02_006"], context);
  if (String(properties["L02_001"]).trim() !== RESIDENTIAL_USE_CODE) return null;

  const [lon, lat] = pointGeometryToLonLat(feature.geometry, context);
  return {
    priceYenPerSqm: parsePrice(String(properties["L02_006"]), context),
    year: parseYear(String(properties["L02_005"]), context),
    lon,
    lat,
  };
}

export function parseLandSurvey(features: readonly GeoJSONFeature[]): ParsedLandSurvey {
  const parsed = features.map(parseFeature);
  const residential = parsed.filter((p): p is LandSurveyPoint => p !== null);
  return { residential, skippedOtherUse: parsed.length - residential.length };
}

async function replaceSurveyPoints(
  client: PoolClient,
  points: readonly LandSurveyPoint[],
  sourceUpdatedAt: Date | null,
): Promise<void> {
  await client.query(`DELETE FROM land_prices WHERE source = $1`, [LAND_SURVEY_SOURCE]);
  await inChunks(points, DEFAULT_WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO land_prices (point, price_yen_per_sqm, year, use_category, source, source_updated_at)
       SELECT ST_SetSRID(ST_GeomFromText(wkt), 4326), price, year, 'residential', $4, $5
       FROM unnest($1::text[], $2::float8[], $3::int[]) AS x(wkt, price, year)`,
      [
        chunk.map((p) => pointWKT([p.lon, p.lat])),
        chunk.map((p) => p.priceYenPerSqm),
        chunk.map((p) => p.year),
        LAND_SURVEY_SOURCE,
        sourceUpdatedAt,
      ],
    );
  });
  await client.query(
    `UPDATE land_prices lp SET ward_code = w.ward_code
     FROM wards w WHERE lp.source = $1 AND ST_Contains(w.geom, lp.point)`,
    [LAND_SURVEY_SOURCE],
  );
}

export interface ImportLandSurveyArgs {
  readonly file: string;
  readonly sourceDate: Date | null;
}

export async function runLandSurveyImport(
  client: PoolClient,
  args: ImportLandSurveyArgs,
): Promise<ImportResult> {
  let raw: string;
  try {
    raw = await readFile(args.file, "utf8");
  } catch (error) {
    throw new Error(`import:land-survey — cannot read ${args.file}`, { cause: error });
  }
  const { residential, skippedOtherUse } = parseLandSurvey(
    parseFeatureCollection(raw, "land-survey"),
  );
  if (residential.length === 0) {
    throw new Error(
      `import:land-survey — no residential points in ${args.file}; check the L02_001 use code in the file header`,
    );
  }
  await replaceSurveyPoints(client, residential, args.sourceDate);
  console.log(
    `import:land-survey — ${String(residential.length)} residential point(s) loaded, ` +
      `${String(skippedOtherUse)} non-residential skipped`,
  );
  return { rowsImported: residential.length, sourceUpdatedAt: args.sourceDate ?? undefined };
}

export function parseArgs(argv: readonly string[]): ImportLandSurveyArgs {
  const file = parseFlagValue(argv, "--file");
  if (!file) throw new Error("import:land-survey requires --file <L02 geojson>");
  return { file, sourceDate: parseDateFlag(argv, "--source-date") };
}

function parseDateFlag(argv: readonly string[], flag: string): Date | null {
  const raw = parseFlagValue(argv, flag);
  if (raw === undefined) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new Error(`${flag} "${raw}" is not a valid date`);
  return date;
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:land-survey",
  commandExample: "pnpm import:land-survey --file data/raw/mlit/l02/L02-26_13.geojson",
  parseArgs,
  source: () => LAND_SURVEY_SOURCE,
  run: runLandSurveyImport,
});
