import { LAYOUTS } from "@tokyo/shared";
import { describe, expect, it, vi } from "vitest";

import type { DbPool } from "../db.js";
import { loadFeatureStore } from "./feature-store.js";
import { toModelParams } from "./model-params.js";

function area(id: string): Record<string, unknown> {
  return { locality_id: id, name_en: null, name_ja: id, ward_code: "13101", lat: 35.6, lon: 139.7 };
}

function stubPool(
  areas: Record<string, unknown>[],
  params: { key: string; value: number }[],
  extra: {
    sources?: unknown[];
    aliases?: unknown[];
    releases?: unknown[];
    versions?: unknown[];
    terrain?: unknown[];
    landTrend?: unknown[];
  } = {},
): DbPool {
  const missing = (): never => {
    throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
  };
  return {
    query: vi.fn(async (text: string) => {
      if (text.includes("agent.feature_sources"))
        return extra.sources ? { rows: extra.sources } : missing();
      if (text.includes("locality_aliases"))
        return extra.aliases ? { rows: extra.aliases } : missing();
      if (text.includes("feature_schema_versions"))
        return extra.versions ? { rows: extra.versions } : missing();
      if (text.includes("locality_terrain"))
        return extra.terrain ? { rows: extra.terrain } : missing();
      if (text.includes("locality_land_trend"))
        return extra.landTrend ? { rows: extra.landTrend } : missing();
      if (text.includes("data_releases"))
        return extra.releases ? { rows: extra.releases } : missing();
      if (text.includes("agent.area_features") && text.includes("ORDER BY locality_id"))
        return { rows: areas };
      if (text.includes("agent.model_params")) return { rows: params };
      if (/agent\.(commute_error_model|ward_rent_bands)/.test(text)) return { rows: [] };
      if (text.includes("col_description")) {
        return {
          rows: [
            { column_name: "locality_id", comment: "Stable id" },
            { column_name: "name_en", comment: null },
          ],
        };
      }
      throw new Error(`unexpected query: ${text}`);
    }),
  };
}

describe("toModelParams", () => {
  it("maps rent_land_elasticity and LAYOUTS mid sizes", () => {
    const p = toModelParams([
      { key: "rent_land_elasticity", value: 0.3555 },
      { key: "reach_decay_minutes", value: 10 },
    ]);
    expect(p.rentElasticity).toBe(0.3555);
    expect(p.layoutAreaSqm["1K"]).toBe(LAYOUTS["1K"].midSqm);
    expect(Object.keys(p.layoutAreaSqm)).toHaveLength(Object.keys(LAYOUTS).length);
  });

  it("throws when the elasticity row is missing", () => {
    expect(() => toModelParams([{ key: "reach_decay_minutes", value: 10 }])).toThrow(
      /rent_land_elasticity/,
    );
  });
});

describe("loadFeatureStore", () => {
  it("returns areas, index, params and non-null column comments", async () => {
    const store = await loadFeatureStore(
      stubPool([area("a"), area("b")], [{ key: "rent_land_elasticity", value: 0.36 }]),
    );
    expect(store.areas.map((a) => a.locality_id)).toEqual(["a", "b"]);
    expect(store.areaIndex.get("b")).toBe(1);
    expect(store.params.rentElasticity).toBe(0.36);
    expect(store.columnComments).toEqual({ locality_id: "Stable id" });
  });

  it("maps the census and daily-life columns, sources, aliases and the latest release", async () => {
    const store = await loadFeatureStore(
      stubPool(
        [
          {
            ...area("a"),
            share_age_0_14: 0.1,
            school_primary_count: 3,
            persons_per_household: 1.8,
          },
        ],
        [{ key: "rent_land_elasticity", value: 0.36 }],
        {
          sources: [
            { feature: "census", source: "e-Stat 2020", vintage: "2020", confidence: "high" },
          ],
          aliases: [{ alias_key: "shimokita", alias: "下北", locality_id: "a" }],
          releases: [{ id: "2026-12-05-ab12" }],
          versions: [{ version: 2 }],
          terrain: [{ locality_id: "a", slope_median_pct: 4.2, building_median_year: 2001 }],
        },
      ),
    );
    expect(store.areas[0]).toMatchObject({
      share_age_0_14: 0.1,
      school_primary_count: 3,
      persons_per_household: 1.8,
    });
    expect(store.areas[0]).toMatchObject({ slope_median_pct: 4.2, building_median_year: 2001 });
    expect(store.sources["census"]).toEqual({
      source: "e-Stat 2020",
      vintage: "2020",
      confidence: "high",
    });
    expect(store.aliases).toEqual([{ aliasKey: "shimokita", alias: "下北", localityId: "a" }]);
    expect(store.release).toBe("2026-12-05-ab12");
    expect(store.schemaVersion).toBe(2);
  });

  it("merges the land-price trend by locality id and leaves the field out when the table is missing", async () => {
    const params = [{ key: "rent_land_elasticity", value: 0.36 }];
    const row = {
      locality_id: "a",
      change_1y_pct: 4,
      change_5y_pct: 35,
      change_10y_pct: null,
      point_count: 3,
      farthest_point_m: 0,
    };
    const merged = await loadFeatureStore(
      stubPool([area("a"), area("b")], params, { landTrend: [row] }),
    );
    expect(merged.areas[0]).toMatchObject({
      land_change_5y_pct: 35,
      land_trend_points: 3,
      land_trend_farthest_m: 0,
    });
    expect(merged.areas[1]).not.toHaveProperty("land_change_5y_pct");
    const without = await loadFeatureStore(stubPool([area("a")], params));
    expect(without.areas[0]).not.toHaveProperty("land_change_5y_pct");
  });

  it("loads with empty sources, aliases and no release while those tables are missing", async () => {
    const store = await loadFeatureStore(
      stubPool([area("a")], [{ key: "rent_land_elasticity", value: 0.36 }]),
    );
    expect(store.sources).toEqual({});
    expect(store.aliases).toEqual([]);
    expect(store.release).toBeNull();
    expect(store.schemaVersion).toBeNull();
  });

  it("rejects an empty view and duplicate ids", async () => {
    const params = [{ key: "rent_land_elasticity", value: 0.36 }];
    await expect(loadFeatureStore(stubPool([], params))).rejects.toThrow(/no rows/);
    await expect(loadFeatureStore(stubPool([area("a"), area("a")], params))).rejects.toThrow(
      /duplicate/,
    );
  });
});
