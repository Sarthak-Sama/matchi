import { describe, expect, it } from "vitest";

import { zeroCountCheck } from "./data-validate.js";

describe("zeroCountCheck", () => {
  it("counts and lists examples with the same predicate", () => {
    const check = zeroCountCheck({
      label: "stations without a Latin name",
      table: "station_groups",
      where: "name_en !~ '[A-Za-z]'",
      examples: { select: "name_ja", orderBy: "name_ja" },
    });

    expect(check.sql).toBe(
      "SELECT count(*)::int AS value FROM station_groups WHERE name_en !~ '[A-Za-z]'",
    );
    expect(check.examplesSql).toBe(
      "SELECT name_ja AS example FROM station_groups WHERE name_en !~ '[A-Za-z]' ORDER BY name_ja LIMIT 5",
    );
    expect(check.expect(0)).toBe(true);
    expect(check.expect(1)).toBe(false);
  });

  it("has no examples query unless asked for", () => {
    const check = zeroCountCheck({ label: "x", table: "wards", where: "NOT ST_IsValid(geom)" });
    expect(check.examplesSql).toBeUndefined();
  });
});
