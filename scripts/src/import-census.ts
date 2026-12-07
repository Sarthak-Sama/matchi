// Loads age and nationality shares per locality from a CSV of the 2020 census small-area tables
// (`pnpm fetch:census` writes it). An empty cell means unknown, never zero; pop_foreign is empty
// because the 2020 tables have no nationality table, so share_foreign stays null.
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { normalizeLocalityName, wardNameKey } from "./import-localities.js";
import { DEFAULT_WRITE_CHUNK, inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords, parseNumericCell } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const VINTAGE = "2020";
const UNMATCHED_EXAMPLES = 10;
const COUNT_COLUMNS = ["pop_total", "pop_0_14", "pop_20_39", "pop_65_plus", "pop_foreign"] as const;

type CountColumn = (typeof COUNT_COLUMNS)[number];

export interface CensusRow {
  readonly localityId: string;
  readonly age0to14: number | null;
  readonly age20to39: number | null;
  readonly age65Plus: number | null;
  readonly foreign: number | null;
}

export interface CensusAggregate {
  readonly rows: CensusRow[];
  readonly unmatched: string[];
  /** Rows joined by town code and by the name fallback. */
  readonly matchedByCode: number;
  readonly matchedByName: number;
}

type Sum = Record<CountColumn, number | null>;

function localityKey(wardCode: string, rawName: string): string {
  return wardNameKey(wardCode, normalizeLocalityName(rawName));
}

/**
 * Sums the rows of each locality, then turns the counts into shares of the total. A column with
 * any empty cell sums to null. Rows join by town_code through `idByTown` when they carry a code
 * the map knows, otherwise by ward code and name through `idByKey`.
 */
export function aggregateCensus(
  records: readonly Record<string, string>[],
  idByKey: ReadonlyMap<string, string>,
  idByTown: ReadonlyMap<string, string> = new Map(),
): CensusAggregate {
  const totals = new Map<string, Sum>();
  const unmatched: string[] = [];
  let matchedByCode = 0;
  let matchedByName = 0;
  records.forEach((record, index) => {
    const context = `census row ${String(index + 2)}`;
    expectColumns(record, ["ward_code", "name_ja", "pop_total"], context);
    const byCode = idByTown.get(record["town_code"] ?? "");
    const localityId =
      byCode ?? idByKey.get(localityKey(record["ward_code"] ?? "", record["name_ja"] ?? ""));
    if (!localityId) {
      unmatched.push(`${record["ward_code"]} ${record["name_ja"]}`);
      return;
    }
    if (byCode) matchedByCode++;
    else matchedByName++;
    const sum: Sum = totals.get(localityId) ?? {
      pop_total: 0,
      pop_0_14: 0,
      pop_20_39: 0,
      pop_65_plus: 0,
      pop_foreign: 0,
    };
    for (const column of COUNT_COLUMNS) {
      const value = parseNumericCell(record[column], context);
      sum[column] = sum[column] === null || value === undefined ? null : sum[column] + value;
    }
    totals.set(localityId, sum);
  });
  const rows = [...totals].flatMap(([localityId, sum]): CensusRow[] => {
    const total = sum.pop_total;
    if (total === null || total <= 0) return [];
    const share = (count: number | null): number | null =>
      count === null ? null : Math.min(1, count / total);
    return [
      {
        localityId,
        age0to14: share(sum.pop_0_14),
        age20to39: share(sum.pop_20_39),
        age65Plus: share(sum.pop_65_plus),
        foreign: share(sum.pop_foreign),
      },
    ];
  });
  return { rows, unmatched, matchedByCode, matchedByName };
}

async function loadIdByKey(client: PoolClient): Promise<Map<string, string>> {
  const { rows } = await client.query<{ locality_id: string; ward_code: string; name_ja: string }>(
    "SELECT locality_id, ward_code, name_ja FROM localities",
  );
  return new Map(rows.map((r) => [localityKey(r.ward_code, r.name_ja), r.locality_id]));
}

async function loadIdByTown(client: PoolClient): Promise<Map<string, string>> {
  const { rows } = await client.query<{ town_code: string; locality_id: string }>(
    "SELECT town_code, locality_id FROM locality_town_codes",
  );
  return new Map(rows.map((r) => [r.town_code, r.locality_id]));
}

export interface ImportCensusArgs {
  readonly file: string;
}

async function runCensusImport(client: PoolClient, args: ImportCensusArgs): Promise<ImportResult> {
  const records = parseCsvRecords(await readFile(args.file, "utf8"));
  const idByKey = await loadIdByKey(client);
  const idByTown = await loadIdByTown(client);
  const { rows, unmatched, matchedByCode, matchedByName } = aggregateCensus(
    records,
    idByKey,
    idByTown,
  );
  console.log(
    `import:census — ${records.length} rows: ${matchedByCode} by town code, ${matchedByName} by name, ${unmatched.length} unmatched`,
  );
  if (unmatched.length > 0) {
    const examples = unmatched.slice(0, UNMATCHED_EXAMPLES).join(", ");
    console.warn(`import:census — unmatched rows (e.g. ${examples})`);
  }
  await client.query("DELETE FROM locality_census");
  const source = path.basename(args.file);
  await inChunks(rows, DEFAULT_WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO locality_census
         (locality_id, share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign, source, vintage)
       SELECT id, a, b, c, d, $6, $7
       FROM unnest($1::text[], $2::real[], $3::real[], $4::real[], $5::real[]) AS t(id, a, b, c, d)`,
      [
        chunk.map((row) => row.localityId),
        chunk.map((row) => row.age0to14),
        chunk.map((row) => row.age20to39),
        chunk.map((row) => row.age65Plus),
        chunk.map((row) => row.foreign),
        source,
        VINTAGE,
      ],
    );
  });
  console.log(`import:census — ${rows.length} localities with shares`);
  return { rowsImported: rows.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:census",
  commandExample: "pnpm import:census --file <csv>",
  parseArgs: (argv): ImportCensusArgs => {
    const file = parseFlagValue(argv, "--file");
    if (file === undefined) throw new Error("import:census requires --file <csv>");
    return { file };
  },
  source: () => "census",
  run: runCensusImport,
});
