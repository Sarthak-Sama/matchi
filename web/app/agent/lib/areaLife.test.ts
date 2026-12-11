import { describe, expect, it } from "vitest";

import { areaLifeSections, lastTrainTime } from "./areaLife";
import type { AreaProfile } from "./types";

const base = {
  localityId: "a",
  dailyLife: {},
  residents: {},
  terrain: {},
  buildings: {},
  catchment: { radiusM: 1040, walkMinutes: 13 },
} as AreaProfile;

describe("area sheet sections", () => {
  it("says after midnight for small-hours times and nothing for evening ones", () => {
    expect(lastTrainTime("00:41")).toBe("00:41 (after midnight)");
    expect(lastTrainTime("23:49")).toBe("23:49");
  });

  it("has no sections when the profile has no figures", () => {
    expect(areaLifeSections(base)).toEqual([]);
  });

  it("leaves out missing counts and states crowding and the last train when present", () => {
    const sections = areaLifeSections({
      ...base,
      dailyLife: { daycare: 4, gym: 0 },
      transit: {
        peakCrowding: {
          operatorJa: "東京地下鉄",
          lineJa: "5号線東西線",
          percent: 160,
          fiscalYear: 2025,
        },
        lastTrain: {
          stationJa: "新宿",
          walkMinutes: 5,
          latest: "00:53",
          operatorJa: "東日本旅客鉄道",
          lineJa: "中央線",
        },
      },
    });
    expect(sections.map((s) => s.title)).toEqual(["Daily life nearby", "Trains"]);
    expect(sections[0]!.lines).toEqual(["Daycare 4 · Gyms 0"]);
    expect(sections[1]!.lines[0]).toContain("160%");
    expect(sections[1]!.lines[1]).toContain("00:53 (after midnight)");
  });
});
