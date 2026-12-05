// Fills line_crowding (migration 0037) from data/line-crowding.csv: MLIT's
// 都市鉄道の混雑率調査, fiscal 2025 (published 2026-07-28), the peak-hour crowding of
// the busiest section of each main line.
//
//   pnpm import:line-crowding [--file data/line-crowding.csv]
//
// Source: 国土交通省 報道発表 令和8年7月28日 "三大都市圏の平均混雑率が増加", attachment
// 資料3 (最混雑区間における混雑率), https://www.mlit.go.jp/report/press/content/002015142.pdf.
// The CSV holds the Tokyo-area rows of that table, typed by hand from the PDF, with the
// rail line of our graph each one describes (rail_operator_ja + rail_line_ja, blank when
// the line is not in the graph). A row whose line is not found in rail_lines is
// reported and stored without a line, never guessed. A full reload.
//
// The rate belongs to one section of the line (usually the one next to the centre),
// not to every station. Callers must say "the busiest section".
import { readFile } from "node:fs/promises";

import type { PoolClient } from "pg";

import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const DEFAULT_FILE = "data/line-crowding.csv";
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
  const lineId = new Map(lines.map((l) => [`${l.operator}|${l.name_ja}`, l.rail_line_id]));
  const unmatched: string[] = [];
  await client.query("DELETE FROM line_crowding");
  for (const r of rows) {
    const wanted = r.railLineJa !== "";
    const id = wanted ? lineId.get(`${r.railOperatorJa}|${r.railLineJa}`) : undefined;
    if (wanted && id === undefined) unmatched.push(`${r.railOperatorJa} ${r.railLineJa}`);
    await client.query(
      `INSERT INTO line_crowding
         (mlit_operator_ja, mlit_line_ja, section_ja, peak_window, peak_rate_pct, fiscal_year, rail_line_id, note, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        r.mlitOperatorJa,
        r.mlitLineJa,
        r.sectionJa,
        r.peakWindow,
        r.peakRatePct,
        r.fiscalYear,
        id ?? null,
        r.note === "" ? null : r.note,
        SOURCE,
      ],
    );
  }
  const mapped = rows.filter((r) => lineId.has(`${r.railOperatorJa}|${r.railLineJa}`));
  const distinctLines = new Set(mapped.map((r) => `${r.railOperatorJa}|${r.railLineJa}`));
  console.log(
    `import:line-crowding — ${rows.length} MLIT rows, ${mapped.length} matched to ${distinctLines.size} of ${lines.length} rail lines`,
  );
  if (unmatched.length > 0)
    console.warn(`import:line-crowding — no rail line for: ${[...new Set(unmatched)].join(", ")}`);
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
