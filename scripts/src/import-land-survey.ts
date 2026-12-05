// Loads the prefectural land survey (都道府県地価調査, MLIT 国土数値情報 L02) into
// land_prices next to the posted-price L01 points. L01 gives about 0.85 points per
// locality; L02 adds the survey's standard lots so more localities have a point
// nearby (D9). derive/land-value.ts reads every residential row, whatever its source.
//
// Attribute names confirmed against the real 2026 Tokyo file (L02-26_13.geojson) and
// the official attribute table, https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-L02-2026.html,
// and its use-category code list (L02_v5_0_IndexNumberCodeType):
//   L02_001  用途区分 use code: "000" = 住宅地 (residential), "005" = 商業地,
//            "009" = 工業地, "020" = 林地, "003" = 宅地見込地; only "000" is loaded
//   L02_005  年度 survey year, an integer (prices are as of 1 July of that year)
//   L02_006  調査価格 price in yen per m2
// (L02_004 is the serial number within the municipality, not a date.)
// Points are kept under source 'mlit-l02', so `import:mlit` (which replaces only
// source 'mlit') leaves them alone and a re-run here replaces only its own rows.
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";

import {
  parseFeatureCollection,
  pickProperty,
  pointGeometryToLonLat,
  pointWKT,
} from "./import-mlit/geojson.js";
import type { GeoJSONFeature } from "./import-mlit/geojson.js";
import { inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

export const LAND_SURVEY_SOURCE = "mlit-l02";

const USE_KEYS = ["L02_001", "use_category"];
const DATE_KEYS = ["L02_005", "year"];
const PRICE_KEYS = ["L02_006", "price_yen_per_sqm"];
const RESIDENTIAL_TOKENS = new Set(["000", "住宅地", "住宅", "residential"]);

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

function parsePrice(raw: unknown, context: string): number {
  const price = Number(String(raw).replace(/,/g, ""));
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`${context}: price must be a positive number, got ${String(raw)}`);
  }
  return price;
}

function parseYear(raw: unknown, context: string): number {
  const match = /^(\d{4})/.exec(String(raw).trim());
  if (!match?.[1]) throw new Error(`${context}: cannot read a year from ${String(raw)}`);
  return Number(match[1]);
}

function parseFeature(feature: GeoJSONFeature, index: number): LandSurveyPoint | null {
  const context = `land-survey feature #${String(index)}`;
  const properties = feature.properties ?? {};
  const row = {
    use: pickProperty(properties, USE_KEYS),
    date: pickProperty(properties, DATE_KEYS),
    price: pickProperty(properties, PRICE_KEYS),
  };
  expectColumns(row, ["use", "date", "price"], context);
  if (!RESIDENTIAL_TOKENS.has(String(row.use).trim().toLowerCase())) return null;

  const [lon, lat] = pointGeometryToLonLat(feature.geometry, context);
  return {
    priceYenPerSqm: parsePrice(row.price, context),
    year: parseYear(row.date, context),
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
  await inChunks(points, 500, async (chunk) => {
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
  readonly sourceDate?: Date;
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
  await replaceSurveyPoints(client, residential, args.sourceDate ?? null);
  console.log(
    `import:land-survey — ${String(residential.length)} residential point(s) loaded, ` +
      `${String(skippedOtherUse)} non-residential skipped`,
  );
  return { rowsImported: residential.length, sourceUpdatedAt: args.sourceDate };
}

export function parseArgs(argv: readonly string[]): ImportLandSurveyArgs {
  const file = parseFlagValue(argv, "--file");
  if (!file) throw new Error("import:land-survey requires --file <L02 geojson>");
  const rawDate = parseFlagValue(argv, "--source-date");
  const sourceDate = rawDate === undefined ? undefined : new Date(rawDate);
  if (sourceDate && Number.isNaN(sourceDate.getTime())) {
    throw new Error(`--source-date "${String(rawDate)}" is not a valid date`);
  }
  return { file, sourceDate };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:land-survey",
  commandExample: "pnpm import:land-survey --file data/raw/mlit/l02/L02-26_13.geojson",
  parseArgs,
  source: () => LAND_SURVEY_SOURCE,
  run: runLandSurveyImport,
});
