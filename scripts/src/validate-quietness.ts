// Checks the quietness features against hand-made labels (D14).
//   pnpm validate:quietness --labels data/quiet-labels.csv
// The labels CSV has `label` (1 = loud, 5 = quiet) and either `locality_id` or
// `name_ja` + `ward_code`. Prints Spearman rho of each feature against the labels
// and exits 1 when the blended quietness_raw falls below MIN_RHO.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createPool } from "./lib/db.js";
import { parseFlagValue } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";

export const MIN_RHO = 0.4;

interface Feature {
  readonly column: string;
  // Noise measures rise as an area gets louder, so they are negated to point the
  // same way as the label.
  readonly sign: 1 | -1;
}

const FEATURES: readonly Feature[] = [
  { column: "residential_zoning_share", sign: 1 },
  { column: "road_rail_exposure_share", sign: -1 },
  { column: "bar_count", sign: -1 },
  { column: "quietness_raw", sign: 1 },
];

interface AreaRow {
  readonly locality_id: string;
  readonly name_ja: string;
  readonly ward_code: string;
  readonly [column: string]: string | number | null;
}

interface Label {
  readonly localityId: string;
  readonly label: number;
}

function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length).fill(0);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]?.v === order[start]?.v) end++;
    // Ties share the mean of the positions they span.
    const mean = (start + end) / 2 + 1;
    for (let k = start; k <= end; k++) out[order[k]?.i ?? 0] = mean;
    start = end + 1;
  }
  return out;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx === 0 || syy === 0 ? NaN : sxy / Math.sqrt(sxx * syy);
}

export function spearman(xs: readonly number[], ys: readonly number[]): number {
  return pearson(ranks(xs), ranks(ys));
}

function resolveLabels(
  records: readonly Record<string, string>[],
  areas: readonly AreaRow[],
): Label[] {
  const byId = new Map(areas.map((a) => [a.locality_id, a.locality_id]));
  const byName = new Map(areas.map((a) => [`${a.ward_code}\u0000${a.name_ja}`, a.locality_id]));
  return records.map((record, index) => {
    const label = Number(record["label"]);
    if (!Number.isInteger(label) || label < 1 || label > 5) {
      throw new Error(
        `labels row ${String(index + 2)}: label must be 1-5, got "${String(record["label"])}"`,
      );
    }
    const id =
      byId.get(record["locality_id"] ?? "") ??
      byName.get(`${record["ward_code"] ?? ""}\u0000${record["name_ja"] ?? ""}`);
    if (id === undefined) {
      throw new Error(
        `labels row ${String(index + 2)}: no locality matches ${JSON.stringify(record)}`,
      );
    }
    return { localityId: id, label };
  });
}

function rhoFor(feature: Feature, labels: readonly Label[], areas: ReadonlyMap<string, AreaRow>) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { localityId, label } of labels) {
    const value = areas.get(localityId)?.[feature.column];
    if (typeof value !== "number") continue;
    xs.push(feature.sign * value);
    ys.push(label);
  }
  return { n: xs.length, rho: xs.length >= 3 ? spearman(xs, ys) : NaN };
}

async function main(): Promise<void> {
  const labelsPath = parseFlagValue(process.argv.slice(2), "--labels");
  if (!labelsPath) throw new Error("validate:quietness requires --labels <csv>");
  if (!process.env["DATABASE_URL"]) throw new Error("DATABASE_URL is not set");

  const pool = createPool();
  try {
    const columns = FEATURES.map((f) => f.column).join(", ");
    const { rows } = await pool.query<AreaRow>(
      `SELECT locality_id, name_ja, ward_code, ${columns} FROM agent.area_features`,
    );
    const labels = resolveLabels(parseCsvRecords(await readFile(labelsPath, "utf8")), rows);
    const areas = new Map(rows.map((r) => [r.locality_id, r]));

    console.log(`validate:quietness — ${String(labels.length)} labelled localities`);
    let blended = NaN;
    for (const feature of FEATURES) {
      const { n, rho } = rhoFor(feature, labels, areas);
      console.log(`  ${feature.column.padEnd(26)} rho=${rho.toFixed(3)} (n=${String(n)})`);
      if (feature.column === "quietness_raw") blended = rho;
    }
    // NaN fails too: a blend that cannot be correlated is not validated.
    if (!(blended >= MIN_RHO)) {
      console.error(`quietness_raw rho is below ${String(MIN_RHO)}`);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
