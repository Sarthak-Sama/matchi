import { describe, expect, it } from "vitest";

import { lastTrainTime, transitSentences } from "./transit";
import type { AreaProfile } from "./types";

const base = { localityId: "a", dailyLife: {}, residents: {}, terrain: {}, buildings: {}, catchment: { radiusM: 1040, walkMinutes: 13 } } as AreaProfile;

describe("transit facts on the area sheet", () => {
  it("says after midnight for small-hours times and nothing for evening ones", () => {
    expect(lastTrainTime("00:41")).toBe("00:41 (after midnight)");
    expect(lastTrainTime("23:49")).toBe("23:49");
  });

  it("is empty when the profile has no transit facts", () => {
    expect(transitSentences(base)).toEqual({ crowding: null, lastTrain: null });
  });

  it("states crowding and last train when present", () => {
    const s = transitSentences({
      ...base,
      transit: {
        peakCrowding: { operatorJa: "東京地下鉄", lineJa: "5号線東西線", percent: 160, fiscalYear: 2025 },
        lastTrain: { stationJa: "新宿", walkMinutes: 5, latest: "00:53", operatorJa: "東日本旅客鉄道", lineJa: "中央線" },
      },
    });
    expect(s.crowding).toContain("160%");
    expect(s.lastTrain).toContain("00:53 (after midnight)");
  });
});
