// Loads data/locality-aliases.csv (alias, ward_code, name_ja, note) into locality_aliases.
// Rows that match no locality are reported and skipped.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { aliasKey } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { wardNameKey } from "./import-localities.js";
import { runImportCliIfMain, parseFlagValue } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";

const SOURCE = "curated";
const DEFAULT_CSV_PATH = path.join(DATA_DIR, "locality-aliases.csv");

export interface ImportAliasesArgs {
  readonly csvPath: string;
}

export async function runAliasImport(
  client: PoolClient,
  args: ImportAliasesArgs,
): Promise<ImportResult> {
  const records = parseCsvRecords(await readFile(args.csvPath, "utf8"));
  const { rows } = await client.query<{ locality_id: string; ward_code: string; name_ja: string }>(
    "SELECT locality_id, ward_code, name_ja FROM localities",
  );
  const idByName = new Map(rows.map((r) => [wardNameKey(r.ward_code, r.name_ja), r.locality_id]));

  const found: { alias: string; key: string; localityId: string }[] = [];
  const unmatched: string[] = [];
  for (const record of records) {
    const alias = record["alias"] ?? "";
    const wardCode = record["ward_code"] ?? "";
    const nameJa = record["name_ja"] ?? "";
    const label = `${alias} -> ${wardCode} ${nameJa}`;
    const localityId = idByName.get(wardNameKey(wardCode, nameJa));
    const key = aliasKey(alias);
    if (!alias || !key || localityId === undefined) unmatched.push(label);
    else found.push({ alias, key, localityId });
  }
  if (unmatched.length > 0) {
    console.warn(
      `import:locality-aliases — ${String(unmatched.length)} row(s) matched no locality: ${unmatched.join("; ")}`,
    );
  }

  await client.query("DELETE FROM locality_aliases WHERE source = $1", [SOURCE]);
  await client.query(
    `INSERT INTO locality_aliases (alias, alias_key, locality_id, source)
     SELECT alias, key, locality_id, $4
     FROM unnest($1::text[], $2::text[], $3::text[]) AS x(alias, key, locality_id)
     ON CONFLICT (alias_key, locality_id) DO UPDATE SET alias = EXCLUDED.alias, source = EXCLUDED.source`,
    [found.map((f) => f.alias), found.map((f) => f.key), found.map((f) => f.localityId), SOURCE],
  );
  console.log(`import:locality-aliases — ${String(found.length)} alias row(s) loaded`);
  return { rowsImported: found.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:locality-aliases",
  commandExample: "pnpm import:locality-aliases",
  parseArgs: (argv) => ({ csvPath: parseFlagValue(argv, "--file") ?? DEFAULT_CSV_PATH }),
  source: () => "locality-aliases",
  run: runAliasImport,
});
