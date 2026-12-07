// Compares the engine's modelled rent per ward and layout with the listing reference
// (data/rent-reference.csv), and validates the fitted layout factors on held-out wards.
//
//   DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/tokyo \
//     pnpm tsx scripts/src/rent-reference/evaluate.ts [--stats-factor]
//
// Reads the local DB only (agent.area_features, model_params, rent_stats). --stats-factor multiplies
// the area rent by rent_stats.market_factor, which shows what `pnpm derive` would write after
// import:rent-reference (the area_features rent is the survey rent times the factor stored at derive
// time, 1 until the first import).
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  LAYOUTS,
  localLandMultiplier,
  median,
  modelledRentYen,
  rentSizeFactor,
  wardMedianLandValues,
} from "@tokyo/shared";
import type { LayoutId, ModelParams } from "@tokyo/shared";
import type { Pool } from "pg";

import { DATA_DIR } from "../data-catalog.js";
import { runIfMain } from "../lib/cli.js";
import { parseCsvRecords } from "../lib/csv.js";
import { withPool } from "../lib/db.js";
import { fitTwoWay, wardFactorGiven } from "./fit.js";
import type { RatioCell } from "./fit.js";

interface AreaRow {
  ward_code: string;
  rent_per_sqm_yen: number | null;
  management_fee_yen: number | null;
  land_value_yen_per_sqm: number | null;
  land_value_nearest_m: number | null;
  land_price_used_fallback: boolean | null;
}

type Cells = Map<string, Map<LayoutId, number>>;

async function loadReference(): Promise<Cells> {
  const text = await readFile(path.join(DATA_DIR, "rent-reference.csv"), "utf8");
  const out: Cells = new Map();
  for (const r of parseCsvRecords(text)) {
    const w = out.get(r["ward_code"]!) ?? new Map<LayoutId, number>();
    w.set(r["layout"] as LayoutId, Number(r["median_rent_yen"]));
    out.set(r["ward_code"]!, w);
  }
  return out;
}

interface Data {
  readonly areasByWard: Map<string, AreaRow[]>;
  readonly params: ModelParams;
  readonly wardMedianLand: Map<string, number>;
}

async function loadData(pool: Pool, statsFactor: boolean): Promise<Data> {
  const { rows } = await pool.query<AreaRow>(
    `SELECT a.ward_code, a.rent_per_sqm_yen * ${statsFactor ? "coalesce(s.market_factor, 1)" : "1"} AS rent_per_sqm_yen,
            a.management_fee_yen, a.land_value_yen_per_sqm, a.land_value_nearest_m, a.land_price_used_fallback
     FROM agent.area_features a
     LEFT JOIN (SELECT ward_code, max(market_factor) AS market_factor FROM rent_stats GROUP BY ward_code) s USING (ward_code)`,
  );
  const mp = new Map(
    (
      await pool.query<{ key: string; value: number }>("SELECT key, value FROM agent.model_params")
    ).rows.map((r) => [r.key, Number(r.value)]),
  );
  const layoutAreaSqm: Record<string, number> = {};
  for (const [id, l] of Object.entries(LAYOUTS)) layoutAreaSqm[id] = l.midSqm;
  const params: ModelParams = {
    rentElasticity: mp.get("rent_land_elasticity")!,
    layoutAreaSqm,
    rentClamp: [mp.get("rent_local_multiplier_min")!, mp.get("rent_local_multiplier_max")!],
  };
  const areasByWard = new Map<string, AreaRow[]>();
  for (const a of rows) areasByWard.set(a.ward_code, [...(areasByWard.get(a.ward_code) ?? []), a]);
  const wardMedianLand = wardMedianLandValues(rows);
  return { areasByWard, params, wardMedianLand };
}

type SizeModel = (layout: LayoutId, areaSqm: number) => number;

/** Ward median over localities of the engine's modelled rent for a layout under a size model. */
function wardModelled(
  d: Data,
  ward: string,
  layout: LayoutId,
  k: SizeModel,
  factor: number,
): number {
  const sqm = LAYOUTS[layout].midSqm;
  const list = d.areasByWard.get(ward) ?? [];
  return median(
    list.flatMap((a) => {
      if (a.rent_per_sqm_yen === null || a.management_fee_yen === null) return [];
      const m = localLandMultiplier(
        {
          landValueYenPerSqm: a.land_value_yen_per_sqm,
          wardMedianLandValue: d.wardMedianLand.get(ward) ?? null,
          landValueNearestM: a.land_value_nearest_m,
          usedFallback: a.land_price_used_fallback,
        },
        d.params,
      );
      return [
        modelledRentYen({
          rentPerSqmYen: a.rent_per_sqm_yen * factor,
          managementFeeYen: a.management_fee_yen,
          landMultiplier: m,
          layoutSqm: sqm,
          sizeFactor: k(layout, sqm),
        }),
      ];
    }),
  );
}

function wardFee(d: Data, ward: string): number {
  return median((d.areasByWard.get(ward) ?? []).map((a) => a.management_fee_yen ?? NaN));
}

/** Ward-level rent per m2 x median land multiplier, the part the size and market factors scale. */
function wardBase(d: Data, ward: string, layout: LayoutId): number {
  // The engine rent is r*m*k*A + fee, with the fee added after. The reference has no fee,
  // so it is compared with the per-sqm part: median(r*m)*A.
  const withoutSizeFactor = wardModelled(d, ward, layout, () => 1, 1);
  return withoutSizeFactor - wardFee(d, ward);
}

function pct(x: number): string {
  return `${(100 * x).toFixed(1)}%`;
}

interface LayoutError {
  layout: LayoutId;
  err: number;
}

function summarise(rows: readonly LayoutError[]): string {
  const layouts = [...new Set(rows.map((r) => r.layout))];
  const lines = [`layout  n   median|err|   bias`];
  for (const l of layouts) {
    const e = rows.filter((r) => r.layout === l).map((r) => r.err);
    lines.push(
      `${l.padEnd(7)} ${String(e.length).padEnd(3)} ${pct(median(e.map(Math.abs))).padStart(10)} ${pct(median(e)).padStart(9)}`,
    );
  }
  const all = rows.map((r) => r.err);
  lines.push(
    `all     ${String(all.length).padEnd(3)} ${pct(median(all.map(Math.abs))).padStart(10)} ${pct(median(all)).padStart(9)}`,
  );
  return lines.join("\n");
}

const describeLayoutFactors = (factors: ReadonlyMap<LayoutId, number>): string =>
  [...factors].map(([l, v]) => `${l} ${v.toFixed(3)}`).join(", ");

async function main(argv: readonly string[]): Promise<void> {
  const ref = await loadReference();
  const d = await withPool((pool) => loadData(pool, argv.includes("--stats-factor")));
  const wards = [...ref.keys()].sort();

  const referenceCells = (w: string): [LayoutId, number][] => [...(ref.get(w) ?? [])];

  const errors = (
    k: SizeModel,
    factor: (w: string) => number,
    subset: readonly string[],
  ): LayoutError[] =>
    subset.flatMap((w) =>
      referenceCells(w).map(([layout, refYen]) => {
        const model = wardModelled(d, w, layout, k, factor(w));
        return { layout, err: (model - wardFee(d, w)) / refYen - 1 };
      }),
    );

  const ratioCells = (subset: readonly string[]): RatioCell[] =>
    subset.flatMap((w) =>
      referenceCells(w).map(([layout, refYen]) => ({
        ward: w,
        layout,
        ratio: refYen / wardBase(d, w, layout),
      })),
    );

  console.log(
    "errors compare engine rent minus management fee with the asking-rent reference (fee excluded)",
  );

  // One factor per layout, fitted on half the wards and scored on the other half, both ways round.
  const half = [wards.filter((_, i) => i % 2 === 0), wards.filter((_, i) => i % 2 === 1)] as const;
  const folds = [
    { train: half[0], test: half[1] },
    { train: half[1], test: half[0] },
  ];
  const heldOut: LayoutError[] = [];
  const inSample: LayoutError[] = [];
  const strict: LayoutError[] = [];
  const strictGiven = new Set<LayoutId>(["1K", "1LDK", "2LDK"]);
  for (const { train, test } of folds) {
    const fit = fitTwoWay(ratioCells(train));
    const layoutFactor: SizeModel = (l) => fit.layoutFactor.get(l) ?? 1;
    const testCells = ratioCells(test);
    heldOut.push(
      ...errors(layoutFactor, (w) => wardFactorGiven(testCells, fit.layoutFactor, w), test),
    );
    inSample.push(...errors(layoutFactor, (w) => fit.wardFactor.get(w) ?? 1, train));
    console.log(
      `\nlayout factors fitted on ${String(train.length)} wards: ${describeLayoutFactors(fit.layoutFactor)}`,
    );

    const givenCells = testCells.filter((c) => strictGiven.has(c.layout));
    const scoredOnOthers = errors(
      layoutFactor,
      (w) => wardFactorGiven(givenCells, fit.layoutFactor, w),
      test,
    ).filter((e) => !strictGiven.has(e.layout));
    strict.push(...scoredOnOthers);
  }
  console.log("\nE. per-layout factor, train wards (in sample)\n" + summarise(inSample));
  console.log(
    "\nF. per-layout factor, HELD-OUT wards (ward factor from the held-out ward's own references)\n" +
      summarise(heldOut),
  );
  console.log(
    "\nG. HELD-OUT wards, ward factor from 1K/1LDK/2LDK only, scored on 1R, 1DK, 2K_2DK, 3LDK\n" +
      summarise(strict),
  );

  const shipped: SizeModel = (_layout, sqm) => rentSizeFactor(sqm);
  console.log(
    "\nH. code as shipped (LAYOUT_RENT_FACTOR), ward factor = current factor (use with --stats-factor)\n" +
      summarise(errors(shipped, () => 1, wards)),
  );

  const all = fitTwoWay(ratioCells(wards));
  console.log("\nall wards: layout factors " + describeLayoutFactors(all.layoutFactor));
  console.log(
    "ward factors " + [...all.wardFactor].map(([w, v]) => `${w} ${v.toFixed(2)}`).join(", "),
  );
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
