// features.ts on SYNTHETIC areas (synthetic-fixtures.ts), not real data.
import { describe, expect, it } from "vitest";

import {
  buildAreaContext,
  dataGap,
  featureTable,
  modelledRent,
  monthlyHours,
  pRentWithin,
  saturate,
} from "./features.js";
import { rentSizeFactor } from "../domain/rent.js";
import { samplePrior } from "./belief.js";
import { noiseFreeUtilities } from "./recommend.js";
import {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./synthetic-fixtures.js";
import { FEATURE_KEYS, type AreaFeatures } from "./types.js";

describe("saturate", () => {
  it("reaches 0.9 at h, 0 at 0, and is increasing", () => {
    expect(saturate(4, 4)).toBeCloseTo(0.9, 12);
    expect(saturate(0, 4)).toBe(0);
    expect(saturate(8, 4)).toBeCloseTo(0.99, 12);
    expect(saturate(2, 4)).toBeLessThan(saturate(3, 4));
  });
  it("never returns NaN (E20: h <= 0 is a step)", () => {
    expect(saturate(1, 0)).toBe(1);
    expect(saturate(Number.NaN, 4)).toBe(0);
  });
});

describe("featureTable", () => {
  it("lists the fourteen features in FEATURE_KEYS order with spec h values", () => {
    expect(featureTable.map((f) => f.key)).toEqual([...FEATURE_KEYS]);
    expect(featureTable.map((f) => f.h)).toEqual([
      4,
      40,
      10,
      12,
      null,
      8,
      0.15,
      0.6,
      0.5,
      6,
      null,
      3,
      0.8,
      10,
    ]);
    expect(featureTable.find((f) => f.key === "road_rail_exposure")!.sign).toBe("negative");
    expect(featureTable.find((f) => f.key === "bars")!.sign).toBe("either");
  });
});

describe("modelledRent", () => {
  const base = syntheticAreas(1)[0]!;
  // The 24 m2 layout (1K) carries its fitted layout factor.
  const k = rentSizeFactor(24);
  it("is r * m * A + f with m clamped to the fallback [0.85, 1.15] (D7)", () => {
    const a: AreaFeatures = {
      ...base,
      rent_per_sqm_yen: 3000,
      management_fee_yen: 5000,
      land_value_yen_per_sqm: 1e6,
      land_value_nearest_m: 100,
    };
    expect(modelledRent(a, 1e6, 24, SYNTHETIC_PARAMS)).toBeCloseTo(3000 * 24 * k + 5000, 6);
    const rich = { ...a, land_value_yen_per_sqm: 1e9 };
    expect(modelledRent(rich, 1e6, 24, SYNTHETIC_PARAMS)).toBeCloseTo(
      3000 * 1.15 * 24 * k + 5000,
      6,
    );
    const poor = { ...a, land_value_yen_per_sqm: 1 };
    expect(modelledRent(poor, 1e6, 24, SYNTHETIC_PARAMS)).toBeCloseTo(
      3000 * 0.85 * 24 * k + 5000,
      6,
    );
  });
  it("D9: shrinks m to exactly 1 at 1,500 m or more and with the fallback flag", () => {
    const rich: AreaFeatures = {
      ...base,
      rent_per_sqm_yen: 3000,
      management_fee_yen: 5000,
      land_value_yen_per_sqm: 1e9,
    };
    const flat = 3000 * 24 * k + 5000;
    expect(
      modelledRent({ ...rich, land_value_nearest_m: 1500 }, 1e6, 24, SYNTHETIC_PARAMS),
    ).toBeCloseTo(flat, 6);
    expect(
      modelledRent({ ...rich, land_value_nearest_m: 4000 }, 1e6, 24, SYNTHETIC_PARAMS),
    ).toBeCloseTo(flat, 6);
    expect(
      modelledRent(
        { ...rich, land_value_nearest_m: 100, land_price_used_fallback: true },
        1e6,
        24,
        SYNTHETIC_PARAMS,
      ),
    ).toBeCloseTo(flat, 6);
    expect(
      modelledRent({ ...rich, land_value_nearest_m: 900 }, 1e6, 24, SYNTHETIC_PARAMS),
    ).toBeCloseTo(3000 * 1.075 * 24 * k + 5000, 6);
  });
  it("uses m = 1 for a null land value and NaN for null rent inputs (E04)", () => {
    const a: AreaFeatures = {
      ...base,
      rent_per_sqm_yen: 3000,
      management_fee_yen: 5000,
      land_value_yen_per_sqm: null,
    };
    expect(modelledRent(a, 1e6, 24, SYNTHETIC_PARAMS)).toBeCloseTo(3000 * 24 * k + 5000, 6);
    expect(modelledRent({ ...a, rent_per_sqm_yen: null }, 1e6, 24, SYNTHETIC_PARAMS)).toBeNaN();
  });
});

describe("monthlyHours", () => {
  it("converts one-way minutes and weekly trips to monthly hours", () => {
    expect(monthlyHours(30, 5)).toBeCloseTo((52 / 12) * 5 * 1, 12);
  });
});

describe("buildAreaContext", () => {
  const areas = syntheticAreas(30);
  const times = syntheticTimes(areas);

  it("excludes null rent and access inputs once, under the first reason (E04), and imputes null lifestyle columns (R9)", () => {
    const broken = areas.map((a) => ({ ...a }));
    broken[0] = { ...broken[0]!, rent_per_sqm_yen: null, line_count: null };
    broken[1] = { ...broken[1]!, residential_zoning_share: null, bar_count: null };
    broken[2] = { ...broken[2]!, line_count: null };
    broken[3] = { ...broken[3]!, reach_restaurant: null };
    broken[4] = { ...broken[4]!, land_value_yen_per_sqm: null, land_value_nearest_m: null };
    expect(dataGap(broken[4]!)).toBeNull();
    const ctx = buildAreaContext(broken, SYNTHETIC_PARAMS, syntheticProfile(), times);
    expect(ctx.excluded).toMatchObject({ nullRent: 1, nullLifestyle: 0, missingAccess: 2 });
    expect([0, 2, 3].map((a) => ctx.feasible[a])).toEqual([0, 0, 0]);
    expect(ctx.feasible[1]).toBe(1);
    const nF = FEATURE_KEYS.length;
    const flagged = FEATURE_KEYS.filter((_, j) => ctx.imputed[nF + j] === 1);
    expect(flagged).toEqual(["residential_calm", "bars"]);
    // The fill is the ward median: area 1 is in ward 1 (i % 3).
    const ward = broken
      .filter((a, i) => i !== 1 && a.ward_code === broken[1]!.ward_code)
      .map((a) => a.residential_zoning_share!);
    ward.sort((x, y) => x - y);
    const mid =
      ward.length % 2
        ? ward[(ward.length - 1) / 2]!
        : (ward[ward.length / 2 - 1]! + ward[ward.length / 2]!) / 2;
    expect(ctx.sat[nF + FEATURE_KEYS.indexOf("residential_calm")]).toBeCloseTo(
      saturate(mid, 0.6),
      12,
    );
    expect(ctx.feasible[4]).toBe(1);
    expect(ctx.sigmaRent[4]).toBe(0.12);
    for (const v of ctx.sat) expect(Number.isFinite(v)).toBe(true);
  });

  it("counts NaN minutes as disconnected and applies firm limits", () => {
    const t = { work: [...(times.work as number[])] };
    t.work[5] = Number.NaN;
    const profile = syntheticProfile({
      budget: { value: 90000, firm: true },
      commuteCap: { value: 30, firm: true },
    });
    const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, profile, t);
    expect(ctx.excluded.disconnected).toBe(1);
    expect(ctx.feasible[5]).toBe(0);
    for (let a = 0; a < areas.length; a++) {
      if (!ctx.feasible[a]) continue;
      expect(ctx.rent[a]).toBeLessThanOrEqual(90000);
      expect(ctx.minutes[0]![a]).toBeLessThanOrEqual(30);
    }
    const total =
      Object.values(ctx.excluded).reduce((s, x) => s + x, 0) +
      ctx.feasible.reduce((s, x) => s + x, 0);
    expect(total).toBe(areas.length);
  });

  it("R6: a firm budget keeps P(rent <= B) >= 0.8 and drops below it, even when the point rent fits", () => {
    const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, syntheticProfile(), times);
    const a = ctx.feasible.findIndex((f) => f === 1);
    const R = ctx.rent[a]!;
    const s = ctx.sigmaRent[a]!;
    // The budget at which P(rent <= B) is exactly 0.8, then 1% either side.
    const B80 = R * Math.exp(0.8416212335729143 * s - (s * s) / 2);
    expect(pRentWithin(R, B80, s)).toBeCloseTo(0.8, 5);
    const at = (B: number) =>
      buildAreaContext(
        areas,
        SYNTHETIC_PARAMS,
        syntheticProfile({ budget: { value: B, firm: true } }),
        times,
      );
    expect(at(B80 * 1.01).feasible[a]).toBe(1);
    expect(B80 * 0.99).toBeGreaterThan(R);
    expect(at(B80 * 0.99).feasible[a]).toBe(0);
  });

  it("uses the budget as scale, else the median modelled rent", () => {
    const withBudget = buildAreaContext(areas, SYNTHETIC_PARAMS, syntheticProfile(), times);
    expect(withBudget.scale).toBe(100000);
    const noBudget = buildAreaContext(
      areas,
      SYNTHETIC_PARAMS,
      syntheticProfile({ budget: undefined }),
      times,
    );
    expect(noBudget.scale).toBeGreaterThan(50000);
    expect(noBudget.scale).toBeLessThan(150000);
  });

  it("R9: a longer walk to the station lowers U for every prior sample, all else equal", () => {
    const pair = [
      areas[0]!,
      {
        ...areas[0]!,
        locality_id: "far-walk",
        nearest_station_walk_min: areas[0]!.nearest_station_walk_min! + 10,
      },
    ];
    const t = { work: [10, 10] };
    const ctx = buildAreaContext(pair, SYNTHETIC_PARAMS, syntheticProfile(), t);
    const util = noiseFreeUtilities(samplePrior(ctx.scale, 1, 500), ctx, syntheticProfile());
    for (let i = 0; i < util.nSamples; i++) expect(util.u[i * 2 + 1]!).toBeLessThan(util.u[i * 2]!);
  });

  it('raising "enough" lowers saturation', () => {
    const plain = buildAreaContext(areas, SYNTHETIC_PARAMS, syntheticProfile(), times);
    const lots = buildAreaContext(
      areas,
      SYNTHETIC_PARAMS,
      syntheticProfile({ enoughMultipliers: { dining: 2 } }),
      times,
    );
    const j = FEATURE_KEYS.indexOf("dining");
    expect(lots.sat[j]!).toBeLessThanOrEqual(plain.sat[j]!);
  });
});
