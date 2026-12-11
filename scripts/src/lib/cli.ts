import { fileURLToPath } from "node:url";

import type { PoolClient } from "pg";

import { createPool } from "./db.js";
import type { ImportResult } from "./import-run.js";
import { runImport } from "./import-run.js";

export function parseFlagValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

export function parseFlagValues(argv: readonly string[], flag: string): string[] {
  const values: string[] = [];
  argv.forEach((arg, index) => {
    if (arg !== flag) return;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    values.push(value);
  });
  return values;
}

export function parseDateFlag(argv: readonly string[], flag: string): Date | undefined {
  const raw = parseFlagValue(argv, flag);
  if (raw === undefined) return undefined;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${flag} "${raw}" is not a valid date`);
  }
  return parsed;
}

export function requireDatabaseUrl(commandExample: string): void {
  if (process.env["DATABASE_URL"]) return;
  console.error(
    "DATABASE_URL is not set. Set it to a PostgreSQL connection string, e.g.\n" +
      `  DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/tokyo ${commandExample}`,
  );
  process.exit(1);
}

export function runIfMain(
  moduleUrl: string,
  main: () => Promise<void> | void,
  errorOutput: "full-error" | "message-only" = "full-error",
): void {
  if (process.argv[1] !== fileURLToPath(moduleUrl)) return;
  Promise.resolve()
    .then(main)
    .catch((err: unknown) => {
      if (errorOutput === "message-only")
        console.error(err instanceof Error ? err.message : String(err));
      else console.error(err);
      process.exit(1);
    });
}

export interface ImportCliOptions<Args, Result extends ImportResult> {
  readonly commandName: string;
  readonly commandExample: string;
  readonly parseArgs: (argv: readonly string[]) => Args;
  readonly source: (args: Args) => string;
  readonly run: (client: PoolClient, args: Args) => Promise<Result>;
}

async function runImportCli<Args, Result extends ImportResult>(
  options: ImportCliOptions<Args, Result>,
): Promise<void> {
  requireDatabaseUrl(options.commandExample);

  const args = options.parseArgs(process.argv.slice(2));
  const pool = createPool();
  try {
    const result = await runImport({ source: options.source(args), pool }, (client) =>
      options.run(client, args),
    );
    console.log(`${options.commandName} complete. rows_imported=${String(result.rowsImported)}`);
  } finally {
    await pool.end();
  }
}

export function runImportCliIfMain<Args, Result extends ImportResult>(
  moduleUrl: string,
  options: ImportCliOptions<Args, Result>,
): void {
  runIfMain(moduleUrl, () => runImportCli(options));
}
