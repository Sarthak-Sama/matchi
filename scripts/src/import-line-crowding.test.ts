import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseLineCrowdingCsv } from "./import-line-crowding.js";

describe("line crowding CSV", () => {
  it("rejects a rate that is not a plausible percent", () => {
    const header = "mlit_operator_ja,mlit_line_ja,section_ja,peak_window,peak_rate_pct,fiscal_year";
    expect(() =>
      parseLineCrowdingCsv(`${header}\n東京地下鉄,東西線,木場→門前仲町,7:50-8:50,16,2025`),
    ).toThrow(/peak_rate_pct/);
  });

  it("parses the committed table: every rate is a percent and the busiest line is the 埼京線 section", () => {
    const rows = parseLineCrowdingCsv(
      readFileSync(new URL("../../data/line-crowding.csv", import.meta.url), "utf8"),
    );
    expect(rows.length).toBeGreaterThan(40);
    expect(Math.max(...rows.map((r) => r.peakRatePct))).toBe(167);
    expect(new Set(rows.map((r) => r.fiscalYear))).toEqual(new Set([2025]));
  });
});
