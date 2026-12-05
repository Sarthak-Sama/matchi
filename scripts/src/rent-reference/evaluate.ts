// Compares the engine's modelled rent per ward and layout with the listing
// reference (data/rent-reference.csv), for the size models under test.
//
//   DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/tokyo \
//     pnpm tsx scripts/src/rent-reference/evaluate.ts [--stats-factor] [--rho 0.63]
//
// Reads the local DB only (agent.area_features, model_params, rent_size_curve,
// rent_stats). --stats-factor multiplies the area rent by rent_stats.market_factor,
// which shows what `pnpm derive` would write after import:rent-reference (the
// area_features rent is the survey rent times the factor stored at derive time,
// 1 until the first import).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  LAYOUTS,
  localLandMultiplier,
  modelledRentYen,
  rentSizeFactor,
  wardMedianLandValues,
} from "@tokyo/shared";
import type { LayoutId, ModelParams } from "@tokyo/shared";
import { Pool } from "pg";

import { parseCsvRecords } from "../lib/csv.js";
import { median } from "../lib/stats.js";
import { fitTwoWay, wardFactorGiven } from "./fit.js";
import type { RatioCell } from "./fit.js";

function medianOrNaN(values: readonly number[]): number {
  return values.length === 0 ? Number.NaN : median(values);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

interface AreaRow {
  ward_code: string;
  rent_per_sqm_yen: number | null;
  management_fee_yen: number | null;
  land_value_yen_per_sqm: number | null;
  land_value_nearest_m: number | null;
  land_price_used_fallback: boolean | null;
}

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

type Cells = Map<string, Map<LayoutId, number>>;

async function loadReference(): Promise<Cells> {
  const text = await readFile(path.join(ROOT, "data/rent-reference.csv"), "utf8");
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
  /** Survey size curve the engine used before LAYOUT_RENT_FACTOR; research comparison only. */
  readonly curve: readonly { tatamiMin: number; relativeToAll: number }[];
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
    (await pool.query<{ key: string; value: number }>("SELECT key, value FROM agent.model_params")).rows.map(
      (r) => [r.key, Number(r.value)],
    ),
  );
  const curve = (
    await pool.query(
      `SELECT tatami_min, tatami_max, relative_to_all FROM agent.rent_size_curve
       WHERE tenure='private_rental' AND size_class_code <> '0' AND relative_to_all IS NOT NULL
         AND period = (SELECT max(period) FROM agent.rent_size_curve) ORDER BY tatami_min`,
    )
  ).rows.map((r) => ({
    tatamiMin: Number(r.tatami_min),
    relativeToAll: Number(r.relative_to_all),
  }));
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
  return { areasByWard, params, curve, wardMedianLand };
}

type SizeModel = (layout: LayoutId, areaSqm: number) => number;

/** Ward median over localities of the engine's modelled rent for a layout under a size model. */
function wardModelled(d: Data, ward: string, layout: LayoutId, k: SizeModel, factor: number): number {
  const sqm = LAYOUTS[layout].midSqm;
  const list = d.areasByWard.get(ward) ?? [];
  return medianOrNaN(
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

/** Ward-level rent per m2 x median land multiplier, the part the size and market factors scale. */
function wardBase(d: Data, ward: string, layout: LayoutId): { base: number; fee: number } {
  // The engine rent is r*m*k*A + fee with the fee added after, so the reference (rent without
  // fee) is compared with the per-sqm part: median(r*m)*A.
  const one = wardModelled(d, ward, layout, () => 1, 1);
  const fee = medianOrNaN((d.areasByWard.get(ward) ?? []).map((a) => a.management_fee_yen ?? NaN));
  return { base: one - fee, fee };
}

function pct(x: number): string {
  return `${(100 * x).toFixed(1)}%`;
}

export function summarise(rows: { layout: LayoutId; err: number }[]): string {
  const layouts = [...new Set(rows.map((r) => r.layout))];
  const lines = [`layout  n   median|err|   bias`];
  for (const l of layouts) {
    const e = rows.filter((r) => r.layout === l).map((r) => r.err);
    lines.push(`${l.padEnd(7)} ${String(e.length).padEnd(3)} ${pct(medianOrNaN(e.map(Math.abs))).padStart(10)} ${pct(medianOrNaN(e)).padStart(9)}`);
  }
  const all = rows.map((r) => r.err);
  lines.push(`all     ${String(all.length).padEnd(3)} ${pct(medianOrNaN(all.map(Math.abs))).padStart(10)} ${pct(medianOrNaN(all)).padStart(9)}`);
  return lines.join("\n");
}

async function main(): Promise<void> {
  const ref = await loadReference();
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"] });
  const d = await loadData(pool, process.argv.includes("--stats-factor"));
  await pool.end();
  const rho = Number(flag("--rho") ?? "0.6");
  const wards = [...ref.keys()].sort();

  // The survey size curve the engine used before LAYOUT_RENT_FACTOR: class of tatami = floor area / 1.62.
  const curve = d.curve;
  const surveyAt = (tatami: number): number => {
    let f = curve[0]?.relativeToAll ?? 1;
    for (const c of curve) if (c.tatamiMin <= tatami) f = c.relativeToAll;
    return f;
  };
  const survey: SizeModel = (_l, sqm) => surveyAt(sqm / 1.62);
  const habitable =
    (r: number): SizeModel =>
    (_l, sqm) =>
      surveyAt((sqm * r) / 1.62);
  const current: SizeModel = (_l, sqm) => rentSizeFactor(sqm);

  const errors = (k: SizeModel, factor: (w: string) => number, subset: readonly string[]) =>
    subset.flatMap((w) =>
      [...(ref.get(w) ?? [])].map(([layout, refYen]) => {
        const fee = wardBase(d, w, layout).fee;
        const model = wardModelled(d, w, layout, k, factor(w));
        return { layout, err: (model - fee) / refYen - 1 };
      }),
    );

  const ratioCells = (k: SizeModel, subset: readonly string[]): RatioCell[] =>
    subset.flatMap((w) =>
      [...(ref.get(w) ?? [])].map(([layout, refYen]) => ({
        ward: w,
        layout,
        ratio: refYen / (wardBase(d, w, layout).base * k(layout, LAYOUTS[layout].midSqm)),
      })),
    );

  console.log("errors compare engine rent minus management fee with the asking-rent reference (fee excluded)\n");
  console.log("A. survey curve, current code, factor 1\n" + summarise(errors(survey, () => 1, wards)));
  const fitFactor = (k: SizeModel) => {
    const cells = ratioCells(k, wards);
    return (w: string) => wardFactorGiven(cells, new Map(), w);
  };
  console.log("\nB. survey curve, ward factor fitted (in sample)\n" + summarise(errors(survey, fitFactor(survey), wards)));
  console.log(`\nC. habitable ratio ${String(rho)}, factor 1\n` + summarise(errors(habitable(rho), () => 1, wards)));
  console.log(`\nD. habitable ratio ${String(rho)}, ward factor fitted\n` + summarise(errors(habitable(rho), fitFactor(habitable(rho)), wards)));

  // E. one factor per layout, fitted on half the wards, scored on the other half (both directions).
  const half = [wards.filter((_, i) => i % 2 === 0), wards.filter((_, i) => i % 2 === 1)] as const;
  const heldOut: { layout: LayoutId; err: number }[] = [];
  const inSample: { layout: LayoutId; err: number }[] = [];
  for (const [train, test] of [[half[0], half[1]], [half[1], half[0]]] as const) {
    const base: SizeModel = () => 1;
    const fit = fitTwoWay(ratioCells(base, train));
    const kFit: SizeModel = (l) => fit.layoutFactor.get(l) ?? 1;
    const testCells = ratioCells(base, test);
    heldOut.push(...errors(kFit, (w) => wardFactorGiven(testCells, fit.layoutFactor, w), test));
    inSample.push(...errors(kFit, (w) => fit.wardFactor.get(w) ?? 1, train));
    console.log(`\nlayout factors fitted on ${String(train.length)} wards: ` + [...fit.layoutFactor].map(([l, v]) => `${l} ${v.toFixed(3)}`).join(", "));
  }
  console.log("\nE. per-layout factor, train wards (in sample)\n" + summarise(inSample));
  console.log("\nF. per-layout factor, HELD-OUT wards (ward factor from the held-out ward's own references)\n" + summarise(heldOut));
  // G. Stricter: the held-out ward's factor comes from 1K, 1LDK and 2LDK only; scored on the other four layouts.
  const strict: { layout: LayoutId; err: number }[] = [];
  for (const [train, test] of [[half[0], half[1]], [half[1], half[0]]] as const) {
    const fit = fitTwoWay(ratioCells(() => 1, train));
    const kFit: SizeModel = (l) => fit.layoutFactor.get(l) ?? 1;
    const given = new Set<LayoutId>(["1K", "1LDK", "2LDK"]);
    const cells = ratioCells(() => 1, test).filter((c) => given.has(c.layout));
    strict.push(
      ...errors(kFit, (w) => wardFactorGiven(cells, fit.layoutFactor, w), test).filter((e) => !given.has(e.layout)),
    );
  }
  console.log("\nG. HELD-OUT wards, ward factor from 1K/1LDK/2LDK only, scored on 1R, 1DK, 2K_2DK, 3LDK\n" + summarise(strict));
  console.log("\nH. code as shipped (LAYOUT_RENT_FACTOR), ward factor = current factor (use with --stats-factor)\n" + summarise(errors(current, () => 1, wards)));
  const all = fitTwoWay(ratioCells(() => 1, wards));
  console.log("\nall wards: layout factors " + [...all.layoutFactor].map(([l, v]) => `${l} ${v.toFixed(3)}`).join(", "));
  console.log("ward factors " + [...all.wardFactor].map(([w, v]) => `${w} ${v.toFixed(2)}`).join(", "));
}

await main();
