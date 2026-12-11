import path from "node:path";

import type { PoolClient } from "pg";

import { LAYOUTS, modelledRentYen, pickRentStat, rentSizeFactor } from "@tokyo/shared";
import type { LayoutId } from "@tokyo/shared";

import { DATA_DIR } from "./data-catalog.js";
import { loadRentStatsByWard } from "./derive/rent-inputs.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords, parseNumericCell } from "./lib/csv.js";
import { readUserFile } from "./lib/files.js";
import type { ImportResult } from "./lib/import-run.js";
import { median } from "./lib/stats.js";
import { expectColumns } from "./lib/validate.js";

const RUN_SOURCE = "rent-reference";
const DEFAULT_CSV_PATH = path.join(DATA_DIR, "rent-reference.csv");

// Asking rents sit about 1.6 to 1.8 times the survey rent; the clamp only guards a bad reference row.
export const MARKET_FACTOR_MIN = 0.8;
export const MARKET_FACTOR_MAX = 2.5;

const REQUIRED_COLUMNS = [
  "ward_code",
  "layout",
  "median_rent_yen",
  "source_note",
  "collected_on",
] as const;

const HOW_TO_CREATE_CSV =
  "Collect median asking rents per ward and layout by hand from listing sites into a CSV with " +
  "the header ward_code,layout,median_rent_yen,source_note,collected_on (or pass --file <path>). " +
  `Layouts: ${Object.keys(LAYOUTS).join(", ")}.`;

export interface ImportRentReferenceArgs {
  readonly csvPath: string;
}

export interface RentReference {
  readonly wardCode: string;
  readonly layout: LayoutId;
  readonly medianRentYen: number;
  readonly sourceNote: string;
  readonly collectedOn: string;
}

export interface MarketFactor {
  readonly factor: number;
  readonly refs: number;
}

function isLayoutId(value: string): value is LayoutId {
  return Object.hasOwn(LAYOUTS, value);
}

export function parseRentReferenceCsv(text: string): RentReference[] {
  return parseCsvRecords(text).map((record, index) => {
    const context = `rent reference row ${String(index + 2)}`;
    expectColumns(record, REQUIRED_COLUMNS, context);
    const layout = record["layout"] ?? "";
    if (!isLayoutId(layout)) {
      throw new Error(
        `${context}: layout "${layout}" is not one of ${Object.keys(LAYOUTS).join(", ")}`,
      );
    }
    const medianRentYen = parseNumericCell(record["median_rent_yen"], context) ?? 0;
    if (medianRentYen <= 0) throw new Error(`${context}: median_rent_yen must be positive`);
    const collectedOn = record["collected_on"] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(collectedOn)) {
      throw new Error(`${context}: collected_on "${collectedOn}" is not YYYY-MM-DD`);
    }
    const sourceNote = record["source_note"] ?? "";
    if (sourceNote === "") throw new Error(`${context}: source_note is required`);
    return { wardCode: record["ward_code"] ?? "", layout, medianRentYen, sourceNote, collectedOn };
  });
}

function clampFactor(factor: number): number {
  return Math.min(MARKET_FACTOR_MAX, Math.max(MARKET_FACTOR_MIN, factor));
}

// The market factor scales perSqmPart only, never the fee.
export interface ModelledRent {
  readonly perSqmPart: number;
  readonly feeYen: number;
}

type ModelledRentLookup = (wardCode: string, layout: LayoutId) => ModelledRent;

/**
 * Per ward: median(reference / perSqmPart) over its references, clamped. The reference is an asking
 * rent without the management fee, the same basis as the survey rent per m2, so the fee is not part
 * of the ratio. Wards without references get the median of the fitted wards' factors.
 */
export function fitMarketFactors(
  references: readonly RentReference[],
  modelledRent: ModelledRentLookup,
  wardCodes: readonly string[],
): Map<string, MarketFactor> {
  const ratios = new Map<string, number[]>();
  for (const ref of references) {
    const list = ratios.get(ref.wardCode) ?? [];
    const { perSqmPart } = modelledRent(ref.wardCode, ref.layout);
    list.push(ref.medianRentYen / perSqmPart);
    ratios.set(ref.wardCode, list);
  }
  const fitted = [...ratios].map(([ward, list]): [string, MarketFactor] => [
    ward,
    { factor: clampFactor(median(list)), refs: list.length },
  ]);
  if (fitted.length === 0) throw new Error("import:rent-reference — no reference rows to fit.");
  const cityWide = median(fitted.map(([, f]) => f.factor));
  const fittedByWard = new Map(fitted);
  return new Map(
    wardCodes.map((ward) => [ward, fittedByWard.get(ward) ?? { factor: cityWide, refs: 0 }]),
  );
}

// The per-sqm rent includes the layout factor, as the engine does; leaving it out would make the
// fitted market factor absorb the layout premium the engine adds again.
async function loadModelledRent(client: PoolClient): Promise<ModelledRentLookup> {
  const byWard = await loadRentStatsByWard(client);
  const currentYear = new Date().getFullYear();
  return (wardCode, layout) => {
    const stats = byWard.get(wardCode);
    if (stats === undefined) {
      throw new Error(
        `import:rent-reference — ward ${wardCode} has no rent_stats row (is the ward code right?)`,
      );
    }
    const { stat } = pickRentStat(stats, { currentYear });
    const sqm = LAYOUTS[layout].midSqm;
    return {
      perSqmPart: modelledRentYen({
        rentPerSqmYen: stat.rent_per_sqm_yen,
        managementFeeYen: 0,
        landMultiplier: 1,
        layoutSqm: sqm,
        sizeFactor: rentSizeFactor(sqm),
      }),
      feeYen: stat.management_fee_yen,
    };
  };
}

function modelledRentTotal(rent: ModelledRent): number {
  return rent.perSqmPart + rent.feeYen;
}

async function writeReferences(
  client: PoolClient,
  references: readonly RentReference[],
  modelledRent: ModelledRentLookup,
): Promise<void> {
  await client.query("DELETE FROM rent_reference");
  for (const ref of references) {
    await client.query(
      `INSERT INTO rent_reference
         (ward_code, layout, median_rent_yen, source_note, collected_on, model_rent_yen)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ref.wardCode,
        ref.layout,
        ref.medianRentYen,
        ref.sourceNote,
        ref.collectedOn,
        modelledRentTotal(modelledRent(ref.wardCode, ref.layout)),
      ],
    );
  }
}

async function writeFactors(
  client: PoolClient,
  factors: ReadonlyMap<string, MarketFactor>,
): Promise<void> {
  for (const [wardCode, { factor, refs }] of factors) {
    await client.query(
      "UPDATE rent_stats SET market_factor = $2, market_refs = $3 WHERE ward_code = $1",
      [wardCode, factor, refs],
    );
  }
}

export async function runRentReferenceImport(
  client: PoolClient,
  args: ImportRentReferenceArgs,
): Promise<ImportResult> {
  const text = await readUserFile(args.csvPath, "import:rent-reference", HOW_TO_CREATE_CSV);
  const references = parseRentReferenceCsv(text);
  if (references.length === 0) {
    throw new Error(`import:rent-reference — ${args.csvPath} has a header but no rows.`);
  }
  const modelledRent = await loadModelledRent(client);
  const { rows: wards } = await client.query<{ ward_code: string }>(
    "SELECT DISTINCT ward_code FROM rent_stats ORDER BY ward_code",
  );
  const factors = fitMarketFactors(
    references,
    modelledRent,
    wards.map((w) => w.ward_code),
  );
  await writeReferences(client, references, modelledRent);
  await writeFactors(client, factors);

  const withRefs = [...factors.values()].filter((f) => f.refs > 0).length;
  console.log(
    `import:rent-reference — ${String(references.length)} reference(s), ${String(withRefs)} ward(s) fitted, ` +
      `${String(factors.size - withRefs)} on the city-wide factor. Re-run \`pnpm derive --only=localities,rent\`.`,
  );
  return { rowsImported: references.length };
}

export function parseArgs(argv: readonly string[]): ImportRentReferenceArgs {
  return { csvPath: parseFlagValue(argv, "--file") ?? DEFAULT_CSV_PATH };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:rent-reference",
  commandExample: "pnpm import:rent-reference",
  parseArgs,
  source: () => RUN_SOURCE,
  run: runRentReferenceImport,
});
