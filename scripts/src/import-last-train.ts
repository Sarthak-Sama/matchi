// Fills station_last_train from data/last-trains.csv, which `pnpm fetch:last-train` writes. Without
// --file it also reads every data/last-trains-*.csv: last trains read in a real browser from
// operators whose sites refuse scripts. A station with no row has no known last train, not "none".
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { serviceDayMinutes } from "./last-train/common.js";
import { DEFAULT_WRITE_CHUNK, inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const REQUIRED = [
  "operator_ja",
  "station_ja",
  "line_ja",
  "direction_ja",
  "last_departure",
  "fetched_on",
] as const;

export interface LastTrainCsvRow {
  readonly operatorJa: string;
  readonly stationJa: string;
  readonly lineJa: string;
  readonly directionJa: string;
  readonly lastDeparture: string;
  readonly lastDepartureMin: number;
  readonly sourceUrl: string | null;
  readonly fetchedOn: string;
}

interface StationGroup {
  readonly station_group_id: string;
  readonly name_ja: string;
}

interface GroupRow {
  readonly groupId: string;
  readonly row: LastTrainCsvRow;
}

export function parseLastTrainCsv(text: string): LastTrainCsvRow[] {
  return parseCsvRecords(text).map((record, index) => {
    const context = `last train row ${String(index + 2)}`;
    expectColumns(record, REQUIRED, context);
    const time = record["last_departure"] ?? "";
    const minutes = serviceDayMinutes(time);
    if (minutes === null) throw new Error(`${context}: last_departure "${time}" is not HH:MM`);
    return {
      operatorJa: record["operator_ja"] ?? "",
      stationJa: (record["station_ja"] ?? "").replace(/駅$/, ""),
      lineJa: record["line_ja"] ?? "",
      directionJa: record["direction_ja"] ?? "",
      lastDeparture: time,
      lastDepartureMin: minutes,
      sourceUrl: record["source_url"] || null,
      fetchedOn: record["fetched_on"] ?? "",
    };
  });
}

// Operators spell some names differently (ケ/ヶ, 麴/麹, an alias in 〈〉).
function stationNameKey(name: string): string {
  return name
    .replace(/〈[^〉]*〉/g, "")
    .replace(/ヶ/g, "ケ")
    .replace(/麹/g, "麴")
    .trim();
}

async function lastTrainCsvFiles(file: string | undefined): Promise<string[]> {
  if (file !== undefined) return [file];
  const browserFiles = (await readdir(DATA_DIR))
    .filter((name) => /^last-trains-.+\.csv$/.test(name))
    .sort();
  return [
    path.join(DATA_DIR, "last-trains.csv"),
    ...browserFiles.map((n) => path.join(DATA_DIR, n)),
  ];
}

function groupIdsByName(groups: readonly StationGroup[]): Map<string, string[]> {
  const idsByName = new Map<string, string[]>();
  for (const group of groups) {
    const key = stationNameKey(group.name_ja);
    const ids = idsByName.get(key) ?? [];
    ids.push(group.station_group_id);
    idsByName.set(key, ids);
  }
  return idsByName;
}

function matchRowsToGroups(rows: readonly LastTrainCsvRow[], groups: readonly StationGroup[]) {
  const idsByName = groupIdsByName(groups);
  const matched: GroupRow[] = [];
  const unmatchedStations = new Set<string>();
  let unmatchedRowCount = 0;
  for (const row of rows) {
    const ids = idsByName.get(stationNameKey(row.stationJa));
    if (!ids) {
      unmatchedStations.add(`${row.operatorJa} ${row.stationJa}`);
      unmatchedRowCount++;
      continue;
    }
    for (const groupId of ids) matched.push({ groupId, row });
  }
  return { matched, unmatchedStations, unmatchedRowCount };
}

function keepLatestPerLine(entries: readonly GroupRow[]): GroupRow[] {
  const latest = new Map<string, GroupRow>();
  for (const entry of entries) {
    const { operatorJa, lineJa, directionJa } = entry.row;
    const key = [entry.groupId, operatorJa, lineJa, directionJa].join("|");
    const known = latest.get(key);
    if (!known || entry.row.lastDepartureMin > known.row.lastDepartureMin) latest.set(key, entry);
  }
  return [...latest.values()];
}

export interface ImportLastTrainArgs {
  readonly file: string | undefined;
}

async function runLastTrainImport(
  client: PoolClient,
  args: ImportLastTrainArgs,
): Promise<ImportResult> {
  const files = await lastTrainCsvFiles(args.file);
  const rows = (await Promise.all(files.map((file) => readFile(file, "utf8")))).flatMap(
    parseLastTrainCsv,
  );
  const { rows: groups } = await client.query<StationGroup>(
    "SELECT station_group_id, name_ja FROM station_groups",
  );
  const { matched, unmatchedStations, unmatchedRowCount } = matchRowsToGroups(rows, groups);
  const rowsToInsert = keepLatestPerLine(matched);

  await client.query("DELETE FROM station_last_train");
  await inChunks(rowsToInsert, DEFAULT_WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO station_last_train
         (station_group_id, operator_ja, line_ja, direction_ja, last_departure, last_departure_min, source_url, fetched_on)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::date[])`,
      [
        chunk.map((e) => e.groupId),
        chunk.map((e) => e.row.operatorJa),
        chunk.map((e) => e.row.lineJa),
        chunk.map((e) => e.row.directionJa),
        chunk.map((e) => e.row.lastDeparture),
        chunk.map((e) => e.row.lastDepartureMin),
        chunk.map((e) => e.row.sourceUrl),
        chunk.map((e) => e.row.fetchedOn),
      ],
    );
  });

  const coveredGroups = new Set(rowsToInsert.map((e) => e.groupId));
  console.log(
    `import:last-train — ${rowsToInsert.length} rows for ${coveredGroups.size} of ${groups.length} station groups ` +
      `(${unmatchedRowCount} of ${rows.length} CSV rows matched no station name)`,
  );
  if (unmatchedStations.size > 0) {
    const examples = [...unmatchedStations].slice(0, 40).join(", ");
    console.warn(`import:last-train — unmatched stations: ${examples}`);
  }
  return { rowsImported: rowsToInsert.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:last-train",
  commandExample: "pnpm import:last-train",
  parseArgs: (argv): ImportLastTrainArgs => ({ file: parseFlagValue(argv, "--file") }),
  source: () => "last-train",
  run: runLastTrainImport,
});
