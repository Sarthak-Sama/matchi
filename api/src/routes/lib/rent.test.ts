import {
  buildAreaContext,
  LAYOUTS,
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
} from "@tokyo/shared";
import type { LayoutId } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { buildRentModel, recomputeLocalityRent } from "./rent.js";

describe("R18: /find and the agent engine give the same rent", () => {
  it("the median rent equals the engine's modelledRent to the yen, for every layout and land-value case", () => {
    const params = {
      ...SYNTHETIC_PARAMS,
      rentElasticity: 0.3555,
      rentClamp: [0.85, 1.15] as const,
    };
    const base = syntheticAreas(1)[0]!;
    // One ward: near and far from a price point, a fallback, and a missing land value.
    const cases = [
      { land: 1_800_000, nearestM: 100, fallback: false },
      { land: 1_500_000, nearestM: 900, fallback: false },
      { land: 400_000, nearestM: 250, fallback: false },
      { land: 1_200_000, nearestM: 100, fallback: true },
      { land: null, nearestM: null, fallback: null },
      { land: 900_000, nearestM: 1_900, fallback: false },
    ];
    const areas = cases.map((c, i) => ({
      ...base,
      locality_id: `l${i}`,
      ward_code: "13101",
      rent_per_sqm_yen: 4300,
      management_fee_yen: 7000,
      land_value_yen_per_sqm: c.land,
      land_value_nearest_m: c.nearestM,
      land_price_used_fallback: c.fallback,
    }));
    const model = buildRentModel(
      params,
      areas.map((a) => ({ wardCode: a.ward_code, landValueYenPerSqm: a.land_value_yen_per_sqm })),
    );

    for (const layout of Object.keys(LAYOUTS) as LayoutId[]) {
      // The engine's own rent vector for a profile with this layout.
      const engineRent = buildAreaContext(areas, params, syntheticProfile({ layout }), {}).rent;
      for (const [i, area] of areas.entries()) {
        const engine = engineRent[i]!;
        const find = recomputeLocalityRent(
          {
            rentPerSqmYen: area.rent_per_sqm_yen!,
            managementFeeYen: area.management_fee_yen!,
            landValueYenPerSqm: area.land_value_yen_per_sqm,
            landValueNearestM: area.land_value_nearest_m,
            landPricePointCount: 5,
            landPriceUsedFallback: area.land_price_used_fallback,
            rentSource: "reins",
            rentSourcePeriod: "2026Q1",
          },
          area.ward_code,
          layout,
          2026,
          model,
        );
        expect(find.medianYen).toBe(Math.round(engine));
      }
    }
  });
});
