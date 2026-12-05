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

export async function runMlitImport(
  client: PoolClient,
  args: ImportMlitArgs,
): Promise<MlitImportResult> {
  const allDate = args.sourceDate;
  const n03Date = args.n03SourceDate ?? allDate ?? null;
  const n02Date = args.n02SourceDate ?? allDate ?? null;
  const l01Date = args.l01SourceDate ?? allDate ?? null;
  const a55Date = args.a55SourceDate ?? allDate ?? null;
  const sourceUpdatedAt =
    [n03Date, n02Date, l01Date, a55Date]
      .filter((date): date is Date => date !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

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

  let rowsImported = 0;
  const wardsResult = await upsertWards(client, wards, n03Date);
  rowsImported += wardsResult.rowsWritten;
  rowsImported += await upsertStations(client, stationGroups, n02Date);
  rowsImported += await upsertRailLines(client, railLines, n02Date);
  rowsImported += await replaceStationLineMembers(client, stationGroups);
  const residentialLandPriceCount = landPrices.filter(
    (r) => r.useCategory === "residential",
  ).length;
  rowsImported += await replaceLandPrices(client, landPrices, l01Date);
  rowsImported += await replaceZoning(client, zoning, a55Date);

  const stationWard = await assignWardCodes(client, "station_groups");
  await assignWardCodes(client, "land_prices");
  if (stationWard.withoutWard > 0) {
    throw new Error(
      `import:mlit — ${String(stationWard.withoutWard)} retained N02 station(s) have no ward assignment`,
    );
  }

  console.log(
    `import:mlit — wards=${wards.length} stations=${stationGroups.length} ` +
      `(from ${rawStations.length} raw feature(s)) rail_lines=${railLines.length} ` +
      `land_prices=${landPrices.length} zoning=${zoning.length}`,
  );
  console.log(
    `import:mlit — ${stationWard.withoutWard} of ${stationGroups.length} imported station(s) have ` +
      `no ward_code (fell outside every imported ward's polygon).`,
  );
  console.log(
    wardsResult.overwrittenDifferentSource.length > 0
      ? `import:mlit — ${wardsResult.overwrittenDifferentSource.length} existing ward(s) with a ` +
          `different source were overwritten: ${wardsResult.overwrittenDifferentSource.join(", ")}`
      : `import:mlit — no existing ward(s) with a different source were overwritten`,
  );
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

  return {
    rowsImported,
    sourceUpdatedAt: sourceUpdatedAt ?? undefined,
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
