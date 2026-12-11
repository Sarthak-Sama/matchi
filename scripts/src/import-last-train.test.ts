import { describe, expect, it } from "vitest";

import { parseLastTrainCsv } from "./import-last-train.js";

describe("last train CSV", () => {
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
