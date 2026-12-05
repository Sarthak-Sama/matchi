import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseLineCrowdingCsv } from "./import-line-crowding.js";
import { parseLastTrainCsv, serviceDayMinutes } from "./import-last-train.js";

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

describe("last train CSV", () => {
  it("counts the small hours as after midnight", () => {
    expect(serviceDayMinutes("00:31")).toBe(24 * 60 + 31);
    expect(serviceDayMinutes("23:58")).toBeLessThan(serviceDayMinutes("00:01") ?? 0);
    expect(serviceDayMinutes("25:00")).toBeNull();
  });

  it("drops a trailing 駅 from the station name and refuses a bad time", () => {
    const header =
      "operator_ja,station_ja,line_ja,direction_ja,last_departure,source_url,fetched_on";
    expect(
      parseLastTrainCsv(`${header}\n東日本旅客鉄道,新宿駅,山手線,内回り,00:23,,2026-12-05`)[0]
        ?.stationJa,
    ).toBe("新宿");
    expect(() =>
      parseLastTrainCsv(`${header}\n東日本旅客鉄道,新宿,山手線,内回り,soon,,2026-12-05`),
    ).toThrow(/HH:MM/);
  });
});
