import type { PoolClient } from "pg";

import { parseDateFlag, parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";
import { loadFeatures } from "./import-mlit/load-features.js";
import { MIN_LAND_PRICES_ROWS, parseLandPrices } from "./import-mlit/land-prices.js";
import { MIN_RAIL_LINES_ROWS, parseRailLines } from "./import-mlit/rail-lines.js";
import { mergeStations } from "./import-mlit/station-merge.js";
import { MIN_STATIONS_ROWS, parseStations } from "./import-mlit/stations.js";
import { assertTokyoWards, MIN_WARDS_ROWS, parseWards } from "./import-mlit/wards.js";
import {
  assignWardCodes,
  MLIT_SOURCE,
  replaceLandPrices,
  replaceStationLineMembers,
  replaceZoning,
  upsertRailLines,
  upsertStations,
  upsertWards,
} from "./import-mlit/write.js";
import { MIN_ZONING_ROWS, parseZoningAreas } from "./import-mlit/zoning.js";

const DEFAULT_PATHS = {
  wards: "data/wards.geojson",
  stations: "data/stations.geojson",
  railLines: "data/rail-lines.geojson",
  landPrices: "data/land-prices.geojson",
  zoning: "data/zoning.geojson",
};

export interface ImportMlitArgs {
  readonly wardsPath?: string;
  readonly stationsPath?: string;
  readonly railLinesPath?: string;
  readonly landPricesPath?: string;
  readonly zoningPath?: string;
  readonly sourceDate?: Date;
  readonly n03SourceDate?: Date;
  readonly n02SourceDate?: Date;
  readonly l01SourceDate?: Date;
  readonly a55SourceDate?: Date;
}

export interface MlitImportResult extends ImportResult {
  readonly overwrittenDifferentSourceWardCodes: readonly string[];
  readonly stationsWithoutWardCode: number;
  readonly residentialLandPriceCount: number;
}

interface SourceDates {
  readonly wards: Date | null;
  readonly stations: Date | null;
  readonly landPrices: Date | null;
  readonly zoning: Date | null;
  readonly earliest: Date | null;
}

function resolveSourceDates(args: ImportMlitArgs): SourceDates {
  const wards = args.n03SourceDate ?? args.sourceDate ?? null;
  const stations = args.n02SourceDate ?? args.sourceDate ?? null;
  const landPrices = args.l01SourceDate ?? args.sourceDate ?? null;
  const zoning = args.a55SourceDate ?? args.sourceDate ?? null;
  const earliest =
    [wards, stations, landPrices, zoning]
      .filter((date): date is Date => date !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  return { wards, stations, landPrices, zoning, earliest };
}

async function loadAllFeatures(args: ImportMlitArgs) {
  const wards = await loadFeatures({
    label: "wards",
    path: args.wardsPath ?? DEFAULT_PATHS.wards,
    min: MIN_WARDS_ROWS,
    parse: parseWards,
  });
  assertTokyoWards(wards);

  const rawStations = await loadFeatures({
    label: "stations",
    path: args.stationsPath ?? DEFAULT_PATHS.stations,
    min: MIN_STATIONS_ROWS,
    parse: parseStations,
  });
  const stationGroups = mergeStations(rawStations);

  const railLines = await loadFeatures({
    label: "rail-lines",
    path: args.railLinesPath ?? DEFAULT_PATHS.railLines,
    min: MIN_RAIL_LINES_ROWS,
    parse: parseRailLines,
  });

  const landPrices = await loadFeatures({
    label: "land-prices",
    path: args.landPricesPath ?? DEFAULT_PATHS.landPrices,
    min: MIN_LAND_PRICES_ROWS,
    parse: parseLandPrices,
  });

  const zoning = await loadFeatures({
    label: "zoning",
    path: args.zoningPath ?? DEFAULT_PATHS.zoning,
    min: MIN_ZONING_ROWS,
    parse: parseZoningAreas,
  });

  return { wards, rawStations, stationGroups, railLines, landPrices, zoning };
}

type LoadedFeatures = Awaited<ReturnType<typeof loadAllFeatures>>;

function logOverwrittenWards(overwrittenWardCodes: readonly string[]): void {
  if (overwrittenWardCodes.length === 0) {
    console.log(`import:mlit — no existing ward(s) with a different source were overwritten`);
    return;
  }
  console.log(
    `import:mlit — ${overwrittenWardCodes.length} existing ward(s) with a ` +
      `different source were overwritten: ${overwrittenWardCodes.join(", ")}`,
  );
}

function logImportSummary(
  features: LoadedFeatures,
  stationsWithoutWard: number,
  overwrittenWardCodes: readonly string[],
  residentialLandPriceCount: number,
): void {
  const { wards, rawStations, stationGroups, railLines, landPrices, zoning } = features;
  console.log(
    `import:mlit — wards=${wards.length} stations=${stationGroups.length} ` +
      `(from ${rawStations.length} raw feature(s)) rail_lines=${railLines.length} ` +
      `land_prices=${landPrices.length} zoning=${zoning.length}`,
  );
  console.log(
    `import:mlit — ${stationsWithoutWard} of ${stationGroups.length} imported station(s) have ` +
      `no ward_code (fell outside every imported ward's polygon).`,
  );
  logOverwrittenWards(overwrittenWardCodes);
  console.log(
    `import:mlit — ${residentialLandPriceCount} of ${landPrices.length} imported land_prices row(s) ` +
      `classified as 'residential' (the only category derive's rent step reads).`,
  );
  if (landPrices.length > 0 && residentialLandPriceCount === 0) {
    console.warn(
      `import:mlit — WARNING: 0 of ${landPrices.length} land_prices row(s) classified as 'residential'. ` +
        `Every station's land-price multiplier will fall back to 1.0 and the station land-price term will ` +
        `vanish for this ward's rent estimates. This usually means the real L01 export uses a use_category ` +
        `field code or spelling this script doesn't recognize (see import-mlit/land-prices.ts's ` +
        `RESIDENTIAL_USE_TOKENS) — check the source file's actual field name/values for use_category.`,
    );
  }
}

export async function runMlitImport(
  client: PoolClient,
  args: ImportMlitArgs,
): Promise<MlitImportResult> {
  const dates = resolveSourceDates(args);
  const features = await loadAllFeatures(args);
  const { wards, stationGroups, railLines, landPrices, zoning } = features;

  let rowsImported = 0;
  const wardsResult = await upsertWards(client, wards, dates.wards);
  rowsImported += wardsResult.rowsWritten;
  rowsImported += await upsertStations(client, stationGroups, dates.stations);
  rowsImported += await upsertRailLines(client, railLines, dates.stations);
  rowsImported += await replaceStationLineMembers(client, stationGroups);
  const residentialLandPriceCount = landPrices.filter(
    (price) => price.useCategory === "residential",
  ).length;
  rowsImported += await replaceLandPrices(client, landPrices, dates.landPrices);
  rowsImported += await replaceZoning(client, zoning, dates.zoning);

  const stationWard = await assignWardCodes(client, "station_groups");
  await assignWardCodes(client, "land_prices");
  if (stationWard.withoutWard > 0) {
    throw new Error(
      `import:mlit — ${String(stationWard.withoutWard)} retained N02 station(s) have no ward assignment`,
    );
  }

  logImportSummary(
    features,
    stationWard.withoutWard,
    wardsResult.overwrittenDifferentSource,
    residentialLandPriceCount,
  );

  return {
    rowsImported,
    sourceUpdatedAt: dates.earliest ?? undefined,
    overwrittenDifferentSourceWardCodes: wardsResult.overwrittenDifferentSource,
    stationsWithoutWardCode: stationWard.withoutWard,
    residentialLandPriceCount,
  };
}

export function parseArgs(argv: readonly string[]): ImportMlitArgs {
  return {
    wardsPath: parseFlagValue(argv, "--wards"),
    stationsPath: parseFlagValue(argv, "--stations"),
    railLinesPath: parseFlagValue(argv, "--rail-lines"),
    landPricesPath: parseFlagValue(argv, "--land-prices"),
    zoningPath: parseFlagValue(argv, "--zoning"),
    sourceDate: parseDateFlag(argv, "--source-date"),
    n03SourceDate: parseDateFlag(argv, "--n03-source-date"),
    n02SourceDate: parseDateFlag(argv, "--n02-source-date"),
    l01SourceDate: parseDateFlag(argv, "--l01-source-date"),
    a55SourceDate: parseDateFlag(argv, "--a55-source-date"),
  };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:mlit",
  commandExample: "pnpm import:mlit --wards ... ",
  parseArgs,
  source: () => MLIT_SOURCE,
  run: runMlitImport,
});
