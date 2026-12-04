import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseFeatureCollection } from "./import-mlit/geojson.js";
import { LAND_SURVEY_SOURCE, parseLandSurvey } from "./import-land-survey.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/land-survey/l02.geojson",
);

describe("land survey parsing", () => {
  it("keeps the residential L02 points and skips other uses", () => {
    const { residential, skippedOtherUse } = parseLandSurvey(
      parseFeatureCollection(readFileSync(fixture, "utf8"), "land-survey"),
    );
    expect(LAND_SURVEY_SOURCE).toBe("mlit-l02");
    expect(skippedOtherUse).toBe(1);
    expect(residential).toEqual([
      { priceYenPerSqm: 780000, year: 2025, lon: 139.66, lat: 35.66 },
      { priceYenPerSqm: 1120000, year: 2025, lon: 139.71, lat: 35.64 },
    ]);
  });
});
