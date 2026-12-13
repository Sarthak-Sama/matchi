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
  const cells: Cells = new Map();
  for (const record of parseCsvRecords(text)) {
    const wardCells = cells.get(record["ward_code"]!) ?? new Map<LayoutId, number>();
    wardCells.set(record["layout"] as LayoutId, Number(record["median_rent_yen"]));
    cells.set(record["ward_code"]!, wardCells);
  }
  return cells;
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
  const modelParams = new Map(
    (
      await pool.query<{ key: string; value: number }>("SELECT key, value FROM agent.model_params")
    ).rows.map((r) => [r.key, Number(r.value)]),
  );
  const layoutAreaSqm: Record<string, number> = {};
  for (const [id, layout] of Object.entries(LAYOUTS)) layoutAreaSqm[id] = layout.midSqm;
  const params: ModelParams = {
    rentElasticity: modelParams.get("rent_land_elasticity")!,
    layoutAreaSqm,
    rentClamp: [
      modelParams.get("rent_local_multiplier_min")!,
      modelParams.get("rent_local_multiplier_max")!,
    ],
  };
  const areasByWard = new Map<string, AreaRow[]>();
  for (const area of rows)
    areasByWard.set(area.ward_code, [...(areasByWard.get(area.ward_code) ?? []), area]);
  const wardMedianLand = wardMedianLandValues(rows);
  return { areasByWard, params, wardMedianLand };
}

type SizeModel = (layout: LayoutId, areaSqm: number) => number;

function wardModelled(
  data: Data,
  ward: string,
  layout: LayoutId,
  sizeModel: SizeModel,
  factor: number,
): number {
  const sqm = LAYOUTS[layout].midSqm;
  const areas = data.areasByWard.get(ward) ?? [];
  return median(
    areas.flatMap((area) => {
      if (area.rent_per_sqm_yen === null || area.management_fee_yen === null) return [];
      const landMultiplier = localLandMultiplier(
        {
          landValueYenPerSqm: area.land_value_yen_per_sqm,
          wardMedianLandValue: data.wardMedianLand.get(ward) ?? null,
          landValueNearestM: area.land_value_nearest_m,
          usedFallback: area.land_price_used_fallback,
        },
        data.params,
      );
      return [
        modelledRentYen({
          rentPerSqmYen: area.rent_per_sqm_yen * factor,
          managementFeeYen: area.management_fee_yen,
          landMultiplier,
          layoutSqm: sqm,
          sizeFactor: sizeModel(layout, sqm),
        }),
      ];
    }),
  );
}

function wardFee(data: Data, ward: string): number {
  return median((data.areasByWard.get(ward) ?? []).map((a) => a.management_fee_yen ?? NaN));
}

function wardBase(data: Data, ward: string, layout: LayoutId): number {
  const withoutSizeFactor = wardModelled(data, ward, layout, () => 1, 1);
  return withoutSizeFactor - wardFee(data, ward);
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

const STRICT_GIVEN_LAYOUTS: ReadonlySet<LayoutId> = new Set<LayoutId>(["1K", "1LDK", "2LDK"]);

interface Evaluation {
  readonly data: Data;
  readonly reference: Cells;
}

function referenceCells({ reference }: Evaluation, ward: string): [LayoutId, number][] {
  return [...(reference.get(ward) ?? [])];
}

function layoutErrors(
  evaluation: Evaluation,
  sizeModel: SizeModel,
  wardFactor: (ward: string) => number,
  wards: readonly string[],
): LayoutError[] {
  const { data } = evaluation;
  return wards.flatMap((ward) =>
    referenceCells(evaluation, ward).map(([layout, referenceYen]) => {
      const model = wardModelled(data, ward, layout, sizeModel, wardFactor(ward));
      return { layout, err: (model - wardFee(data, ward)) / referenceYen - 1 };
    }),
  );
}

function ratioCells(evaluation: Evaluation, wards: readonly string[]): RatioCell[] {
  return wards.flatMap((ward) =>
    referenceCells(evaluation, ward).map(([layout, referenceYen]) => ({
      ward,
      layout,
      ratio: referenceYen / wardBase(evaluation.data, ward, layout),
    })),
  );
}

interface FoldErrors {
  heldOut: LayoutError[];
  inSample: LayoutError[];
  strict: LayoutError[];
}

function crossValidate(evaluation: Evaluation, wards: readonly string[]): FoldErrors {
  const half = [wards.filter((_, i) => i % 2 === 0), wards.filter((_, i) => i % 2 === 1)] as const;
  const folds = [
    { train: half[0], test: half[1] },
    { train: half[1], test: half[0] },
  ];
  const errors: FoldErrors = { heldOut: [], inSample: [], strict: [] };
  for (const { train, test } of folds) {
    const fit = fitTwoWay(ratioCells(evaluation, train));
    const layoutFactor: SizeModel = (layout) => fit.layoutFactor.get(layout) ?? 1;
    const testCells = ratioCells(evaluation, test);
    errors.heldOut.push(
      ...layoutErrors(
        evaluation,
        layoutFactor,
        (ward) => wardFactorGiven(testCells, fit.layoutFactor, ward),
        test,
      ),
    );
    errors.inSample.push(
      ...layoutErrors(evaluation, layoutFactor, (ward) => fit.wardFactor.get(ward) ?? 1, train),
    );
    console.log(
      `\nlayout factors fitted on ${String(train.length)} wards: ${describeLayoutFactors(fit.layoutFactor)}`,
    );

    const givenCells = testCells.filter((cell) => STRICT_GIVEN_LAYOUTS.has(cell.layout));
    const scoredOnOthers = layoutErrors(
      evaluation,
      layoutFactor,
      (ward) => wardFactorGiven(givenCells, fit.layoutFactor, ward),
      test,
    ).filter((error) => !STRICT_GIVEN_LAYOUTS.has(error.layout));
    errors.strict.push(...scoredOnOthers);
  }
  return errors;
}

async function main(argv: readonly string[]): Promise<void> {
  const reference = await loadReference();
  const data = await withPool((pool) => loadData(pool, argv.includes("--stats-factor")));
  const evaluation: Evaluation = { data, reference };
  const wards = [...reference.keys()].sort();

  console.log(
    "errors compare engine rent minus management fee with the asking-rent reference (fee excluded)",
  );

  const { heldOut, inSample, strict } = crossValidate(evaluation, wards);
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
      summarise(layoutErrors(evaluation, shipped, () => 1, wards)),
  );

  const all = fitTwoWay(ratioCells(evaluation, wards));
  console.log("\nall wards: layout factors " + describeLayoutFactors(all.layoutFactor));
  console.log(
    "ward factors " + [...all.wardFactor].map(([w, v]) => `${w} ${v.toFixed(2)}`).join(", "),
  );
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)));
