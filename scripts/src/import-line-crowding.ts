// Fills line_crowding from data/line-crowding.csv: MLIT's 都市鉄道の混雑率調査 (fiscal 2025,
// https://www.mlit.go.jp/report/press/content/002015142.pdf), typed by hand from the PDF. A row whose
// rail line is not in rail_lines is reported and stored without a line, never guessed.
// The rate belongs to one section of the line, not to every station.
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const DEFAULT_FILE = path.join(DATA_DIR, "line-crowding.csv");
const SOURCE = "mlit-congestion-2025";
const REQUIRED = [
  "mlit_operator_ja",
  "mlit_line_ja",
  "section_ja",
  "peak_window",
  "peak_rate_pct",
  "fiscal_year",
] as const;

export interface LineCrowdingRow {
  readonly mlitOperatorJa: string;
  readonly mlitLineJa: string;
  readonly sectionJa: string;
  readonly peakWindow: string;
  readonly peakRatePct: number;
  readonly fiscalYear: number;
  readonly railOperatorJa: string;
  readonly railLineJa: string;
  readonly note: string;
}

export function parseLineCrowdingCsv(text: string): LineCrowdingRow[] {
  return parseCsvRecords(text).map((record, index) => {
    const context = `line crowding row ${String(index + 2)}`;
    expectColumns(record, REQUIRED, context);
    const rate = Number(record["peak_rate_pct"]);
    const year = Number(record["fiscal_year"]);
    if (!Number.isInteger(rate) || rate < 20 || rate > 300)
      throw new Error(
        `${context}: peak_rate_pct "${record["peak_rate_pct"] ?? ""}" is not a percent between 20 and 300`,
      );
    if (!Number.isInteger(year)) throw new Error(`${context}: fiscal_year is not a year`);
    return {
      mlitOperatorJa: record["mlit_operator_ja"] ?? "",
      mlitLineJa: record["mlit_line_ja"] ?? "",
      sectionJa: record["section_ja"] ?? "",
      peakWindow: record["peak_window"] ?? "",
      peakRatePct: rate,
      fiscalYear: year,
      railOperatorJa: record["rail_operator_ja"] ?? "",
      railLineJa: record["rail_line_ja"] ?? "",
      note: record["note"] ?? "",
    };
  });
}

export interface ImportLineCrowdingArgs {
  readonly file: string;
}

function lineKey(operator: string, line: string): string {
  return `${operator}|${line}`;
}

async function runLineCrowdingImport(
  client: PoolClient,
  args: ImportLineCrowdingArgs,
): Promise<ImportResult> {
  const rows = parseLineCrowdingCsv(await readFile(args.file, "utf8"));
  const { rows: lines } = await client.query<{
    rail_line_id: string;
    operator: string;
    name_ja: string;
  }>("SELECT rail_line_id, operator, name_ja FROM rail_lines");
  const railLineIds = new Map(lines.map((l) => [lineKey(l.operator, l.name_ja), l.rail_line_id]));

  const railLineIdOfRow: (string | null)[] = [];
  const matchedLines = new Set<string>();
  const unmatchedLines = new Set<string>();
  for (const row of rows) {
    const hasRailLine = row.railLineJa !== "";
    const key = lineKey(row.railOperatorJa, row.railLineJa);
    const id = hasRailLine ? railLineIds.get(key) : undefined;
    if (id !== undefined) {
      matchedLines.add(key);
    } else if (hasRailLine) {
      unmatchedLines.add(`${row.railOperatorJa} ${row.railLineJa}`);
    }
    railLineIdOfRow.push(id ?? null);
  }

  await client.query("DELETE FROM line_crowding");
  await client.query(
    `INSERT INTO line_crowding
       (mlit_operator_ja, mlit_line_ja, section_ja, peak_window, peak_rate_pct, fiscal_year, rail_line_id, note, source)
     SELECT *, $9 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::text[], $8::text[])`,
    [
      rows.map((r) => r.mlitOperatorJa),
      rows.map((r) => r.mlitLineJa),
      rows.map((r) => r.sectionJa),
      rows.map((r) => r.peakWindow),
      rows.map((r) => r.peakRatePct),
      rows.map((r) => r.fiscalYear),
      railLineIdOfRow,
      rows.map((r) => (r.note === "" ? null : r.note)),
      SOURCE,
    ],
  );

  const matchedRows = railLineIdOfRow.filter((id) => id !== null).length;
  console.log(
    `import:line-crowding — ${rows.length} MLIT rows, ${matchedRows} matched to ${matchedLines.size} of ${lines.length} rail lines`,
  );
  if (unmatchedLines.size > 0) {
    console.warn(`import:line-crowding — no rail line for: ${[...unmatchedLines].join(", ")}`);
  }
  return { rowsImported: rows.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:line-crowding",
  commandExample: "pnpm import:line-crowding",
  parseArgs: (argv): ImportLineCrowdingArgs => ({
    file: parseFlagValue(argv, "--file") ?? DEFAULT_FILE,
  }),
  source: () => "line-crowding",
  run: runLineCrowdingImport,
});
