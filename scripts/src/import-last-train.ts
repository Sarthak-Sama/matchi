// Fills station_last_train (migration 0037) from data/last-trains.csv (committed),
// which `pnpm fetch:last-train` writes.
//
//   pnpm import:last-train [--file data/last-trains.csv]
// Without --file it also reads every other data/last-trains-*.csv: last trains read in a
// real browser from operator sites that refuse scripts (Tokyo Metro, Tobu, Keisei,
// Keikyu, ...), until the ODPT token replaces them.
//
// A row is attached to the station group with the same Japanese name (the groups
// merge stations within 300 m, so 新宿 is one group for JR, Metro and Toei). A row whose
// station name matches no group is reported and dropped. Only Toei, JR East, Keio, Odakyu, Seibu
// and Tokyu rows exist: a station with no row has no known last train, not "none". A full reload.
import { readFile, readdir } from "node:fs/promises";

import type { PoolClient } from "pg";

import { inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { expectColumns } from "./lib/validate.js";

const DEFAULT_FILE = "data/last-trains.csv";
const REQUIRED = [
  "operator_ja",
  "station_ja",
  "line_ja",
  "direction_ja",
  "last_departure",
  "fetched_on",
] as const;
const WRITE_CHUNK = 500;

export interface LastTrainRow {
  readonly operatorJa: string;
  readonly stationJa: string;
  readonly lineJa: string;
  readonly directionJa: string;
  readonly lastDeparture: string;
  /** Minutes after 00:00 of the service day: 00:00 to 03:59 count as after midnight. */
  readonly lastDepartureMin: number;
  readonly sourceUrl: string | null;
  readonly fetchedOn: string;
}

/** "HH:MM" to minutes of the service day, or null when it is not a time. */
export function serviceDayMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return (h < 4 ? h + 24 : h) * 60 + min;
}

export function parseLastTrainCsv(text: string): LastTrainRow[] {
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

export interface ImportLastTrainArgs {
  readonly file: string;
}

async function runLastTrainImport(
  client: PoolClient,
  args: ImportLastTrainArgs,
): Promise<ImportResult> {
  const browserFiles = (await readdir("data")).filter((f) => /^last-trains-.+\.csv$/.test(f)).map((f) => `data/${f}`);
  const files = args.file === DEFAULT_FILE ? [DEFAULT_FILE, ...browserFiles] : [args.file];
  const rows = (await Promise.all(files.map((f) => readFile(f, "utf8")))).flatMap(parseLastTrainCsv);
  const { rows: groups } = await client.query<{ station_group_id: string; name_ja: string }>(
    "SELECT station_group_id, name_ja FROM station_groups",
  );
  const byName = new Map<string, string[]>();
  // Operators spell some names differently (ケ/ヶ, 麴/麹, an alias in 〈〉).
  const key = (name: string): string => name.replace(/〈[^〉]*〉/g, "").replace(/ヶ/g, "ケ").replace(/麹/g, "麴").trim();
  for (const g of groups)
    byName.set(key(g.name_ja), [...(byName.get(key(g.name_ja)) ?? []), g.station_group_id]);

  const entries: { id: string; row: LastTrainRow }[] = [];
  const unmatched = new Set<string>();
  let unmatchedRows = 0;
  for (const row of rows) {
    const ids = byName.get(key(row.stationJa));
    if (!ids) {
      unmatched.add(`${row.operatorJa} ${row.stationJa}`);
      unmatchedRows++;
    } else for (const id of ids) entries.push({ id, row });
  }
  // A group seen twice with the same line and direction keeps the latest time.
  const keyed = new Map<string, { id: string; row: LastTrainRow }>();
  for (const e of entries) {
    const key = [e.id, e.row.operatorJa, e.row.lineJa, e.row.directionJa].join("|");
    const known = keyed.get(key);
    if (!known || e.row.lastDepartureMin > known.row.lastDepartureMin) keyed.set(key, e);
  }
  const final = [...keyed.values()];

  await client.query("DELETE FROM station_last_train");
  await inChunks(final, WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO station_last_train
         (station_group_id, operator_ja, line_ja, direction_ja, last_departure, last_departure_min, source_url, fetched_on)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::date[])`,
      [
        chunk.map((e) => e.id),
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
  const covered = new Set(final.map((e) => e.id));
  console.log(
    `import:last-train — ${final.length} rows for ${covered.size} of ${groups.length} station groups ` +
      `(${unmatchedRows} of ${rows.length} CSV rows matched no station name)`,
  );
  if (unmatched.size > 0)
    console.warn(
      `import:last-train — unmatched stations: ${[...unmatched].slice(0, 40).join(", ")}`,
    );
  return { rowsImported: final.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:last-train",
  commandExample: "pnpm import:last-train",
  parseArgs: (argv): ImportLastTrainArgs => ({
    file: parseFlagValue(argv, "--file") ?? DEFAULT_FILE,
  }),
  source: () => "last-train",
  run: runLastTrainImport,
});
