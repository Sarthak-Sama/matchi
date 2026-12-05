// Loads age and nationality shares per locality from the 2020 census small-area
// tables (e-Stat 国勢調査 小地域集計, Tokyo, one row per 町丁・字).
//
//   pnpm import:census --file data/raw/census/tokyo-2020.csv
//
// The e-Stat tables are separate files with their own column codes, so this
// loader reads one UTF-8 CSV you prepare from them, with the header
//   ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign
// and one row per 町丁・字 (chome rows are summed per locality here). Map the
// e-Stat columns like this:
//   ward_code    the first 5 digits of KEY_CODE (13101 to 13123)
//   name_ja      町丁・字等名 (S_NAME) without the ward name
//   pop_total    総数 of the age table
//   pop_0_14     age bands 0-4 + 5-9 + 10-14
//   pop_20_39    age bands 20-24 + 25-29 + 30-34 + 35-39
//   pop_65_plus  age bands 65-69 + 70-74 + 75-79 + 80-84 + 85 and over
//   pop_foreign  外国人 of the nationality table
// An empty cell means unknown (secret or not published) and gives a null share
// for that locality; it is never read as zero. pop_foreign is empty in the
// 2020 small-area tables (no nationality table), so share_foreign stays null.
// An optional town_code column (the 9-digit town part of KEY_CODE, see
// locality_town_codes) joins a row by code; rows without one, or with a code
// not in the table, fall back to ward code plus normalised name. Rows with no
// match are logged and skipped. `pnpm fetch:census` writes this file from e-Stat.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";

import { normalizeLocalityName } from "./import-localities.js";
import { inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords, parseNumericCell } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const VINTAGE = "2020";
const WRITE_CHUNK = 500;
const UNMATCHED_EXAMPLES = 10;
const COUNT_COLUMNS = ["pop_total", "pop_0_14", "pop_20_39", "pop_65_plus", "pop_foreign"] as const;

type CountColumn = (typeof COUNT_COLUMNS)[number];

export interface CensusRow {
  readonly localityId: string;
  readonly shares: readonly [
    age0to14: number | null,
    age20to39: number | null,
    age65Plus: number | null,
    foreign: number | null,
  ];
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
  return `${wardCode}\u0000${normalizeLocalityName(rawName)}`;
}

/**
 * Sums the rows of each locality (chome, or several town codes), then turns the
 * counts into shares of the total. A column with any empty cell sums to null.
 * Rows join by town_code through `idByTown` when they carry one the map knows,
 * otherwise by ward code and name through `idByKey`.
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
    const localityId = byCode ?? idByKey.get(localityKey(record["ward_code"] ?? "", record["name_ja"] ?? ""));
    if (!localityId) {
      unmatched.push(`${record["ward_code"]} ${record["name_ja"]}`);
      return;
    }
    if (byCode) matchedByCode++;
    else matchedByName++;
    const sum: Sum = totals.get(localityId) ?? { pop_total: 0, pop_0_14: 0, pop_20_39: 0, pop_65_plus: 0, pop_foreign: 0 };
    for (const column of COUNT_COLUMNS) {
      const value = parseNumericCell(record[column], context);
      sum[column] = sum[column] === null || value === undefined ? null : sum[column] + value;
    }
    totals.set(localityId, sum);
  });
  const rows = [...totals]
    .filter(([, sum]) => sum.pop_total !== null && sum.pop_total > 0)
    .map(([localityId, sum]): CensusRow => {
      const total = sum.pop_total ?? 1;
      const share = (count: number | null): number | null => (count === null ? null : Math.min(1, count / total));
      return {
        localityId,
        shares: [share(sum.pop_0_14), share(sum.pop_20_39), share(sum.pop_65_plus), share(sum.pop_foreign)],
      };
    });
  return { rows, unmatched, matchedByCode, matchedByName };
}

async function loadIdByKey(client: PoolClient): Promise<Map<string, string>> {
  const { rows } = await client.query<{ locality_id: string; ward_code: string; name_ja: string }>(
    "SELECT locality_id, ward_code, name_ja FROM localities",
  );
  return new Map(rows.map((r) => [localityKey(r.ward_code, r.name_ja), r.locality_id]));
}

/** town_code -> locality_id; empty before migration 0034 or while the table is unfilled. */
async function loadIdByTown(client: PoolClient): Promise<Map<string, string>> {
  const exists = await client.query("SELECT to_regclass('public.locality_town_codes') AS t");
  if ((exists.rows[0] as { t: string | null }).t === null) return new Map();
  const { rows } = await client.query<{ town_code: string; locality_id: string }>(
    "SELECT town_code, locality_id FROM locality_town_codes",
  );
  return new Map(rows.map((r) => [r.town_code, r.locality_id]));
}

export interface ImportCensusArgs {
  readonly file: string;
}

async function runCensusImport(client: PoolClient, args: ImportCensusArgs): Promise<ImportResult> {
  const text = (await readFile(args.file, "utf8")).replace(/^\uFEFF/, "");
  const records = parseCsvRecords(text);
  const { rows, unmatched, matchedByCode, matchedByName } = aggregateCensus(
    records,
    await loadIdByKey(client),
    await loadIdByTown(client),
  );
  console.log(
    `import:census — ${records.length} rows: ${matchedByCode} by town code, ${matchedByName} by name, ${unmatched.length} unmatched`,
  );
  if (unmatched.length > 0) {
    const examples = unmatched.slice(0, UNMATCHED_EXAMPLES).join(", ");
    console.warn(`import:census — unmatched rows (e.g. ${examples})`);
  }
  // A full reload, so a locality that dropped out of the file does not keep old shares.
  await client.query("DELETE FROM locality_census");
  const source = path.basename(args.file);
  await inChunks(rows, WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO locality_census
         (locality_id, share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign, source, vintage)
       SELECT id, a, b, c, d, $6, $7
       FROM unnest($1::text[], $2::real[], $3::real[], $4::real[], $5::real[]) AS t(id, a, b, c, d)`,
      [
        chunk.map((row) => row.localityId),
        chunk.map((row) => row.shares[0]),
        chunk.map((row) => row.shares[1]),
        chunk.map((row) => row.shares[2]),
        chunk.map((row) => row.shares[3]),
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
