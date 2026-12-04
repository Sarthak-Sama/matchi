// Loads data/locality-aliases.csv (alias, ward_code, name_ja, note) into
// locality_aliases (D18). Each row names an official locality by ward and 町
// name; rows that match no locality are reported and skipped.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { runImportCliIfMain, parseFlagValue } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";

const SOURCE = "curated";
const DEFAULT_CSV_PATH = path.join(DATA_DIR, "locality-aliases.csv");

type KeyFn = (name: string) => string;

// romanizedKey lives in the API (api/src/routes/lib/text-ranking.ts) and is the
// key the agent matches user text with, so it is loaded from there rather than
// copied; a static import would fall outside this package's rootDir.
async function loadRomanizedKey(): Promise<KeyFn> {
  const file = fileURLToPath(new URL("../../api/src/routes/lib/text-ranking.ts", import.meta.url));
  const mod = (await import(/* @vite-ignore */ file)) as { romanizedKey: KeyFn };
  return mod.romanizedKey;
}

// Latin names use romanizedKey. It strips everything that is not a-z or 0-9, so
// Japanese names (which it would empty) fall back to their NFKC form.
export function aliasKey(alias: string, romanizedKey: KeyFn): string {
  return (
    romanizedKey(alias) ||
    alias
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "")
  );
}

export interface ImportAliasesArgs {
  readonly csvPath: string;
}

export async function runAliasImport(
  client: PoolClient,
  args: ImportAliasesArgs,
): Promise<ImportResult> {
  const romanizedKey = await loadRomanizedKey();
  const records = parseCsvRecords(await readFile(args.csvPath, "utf8"));
  const { rows } = await client.query<{ locality_id: string; ward_code: string; name_ja: string }>(
    "SELECT locality_id, ward_code, name_ja FROM localities",
  );
  const idByName = new Map(rows.map((r) => [`${r.ward_code}\u0000${r.name_ja}`, r.locality_id]));

  const found: { alias: string; key: string; localityId: string }[] = [];
  const unmatched: string[] = [];
  for (const record of records) {
    const alias = record["alias"] ?? "";
    const label = `${alias} -> ${record["ward_code"] ?? ""} ${record["name_ja"] ?? ""}`;
    const localityId = idByName.get(`${record["ward_code"] ?? ""}\u0000${record["name_ja"] ?? ""}`);
    const key = aliasKey(alias, romanizedKey);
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
