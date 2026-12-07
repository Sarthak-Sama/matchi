import { describe, expect, it } from "vitest";

import { aggregateCensus } from "./import-census.js";

const HEADER = "ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign,town_code";

function records(lines: string[]): Record<string, string>[] {
  const [header, ...rows] = [HEADER, ...lines].map((line) => line.split(","));
  return rows.map((row) => Object.fromEntries(row.map((cell, i) => [header![i]!, cell])));
}

describe("aggregateCensus", () => {
  const idByKey = new Map([["13113\u0000初台", "13113-hatsudai"]]);

  it("sums chome rows into one locality's shares and reports the unmatched row", () => {
    const { rows, unmatched } = aggregateCensus(
      records([
        "13113,初台１丁目,1000,100,400,200,50,",
        "13113,初台2丁目,1000,200,300,100,150,",
        "13113,どこにもない町,500,50,50,50,0,",
      ]),
      idByKey,
    );
    expect(unmatched).toEqual(["13113 どこにもない町"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.localityId).toBe("13113-hatsudai");
    expect(rows[0]).toMatchObject({
      age0to14: 0.15,
      age20to39: 0.35,
      age65Plus: 0.15,
      foreign: 0.1,
    });
  });

  it("joins by town code before name, and reads an empty cell as unknown, not zero", () => {
    const { rows, matchedByCode, matchedByName } = aggregateCensus(
      records(["13113,別名で書かれた町,1000,100,400,200,,131130010", "13113,初台,200,,100,20,,"]),
      idByKey,
      new Map([["131130010", "13113-code-only"]]),
    );
    expect([matchedByCode, matchedByName]).toEqual([1, 1]);
    expect(rows.find((r) => r.localityId === "13113-code-only")).toMatchObject({
      age0to14: 0.1,
      age20to39: 0.4,
      age65Plus: 0.2,
      foreign: null,
    });
    expect(rows.find((r) => r.localityId === "13113-hatsudai")).toMatchObject({
      age0to14: null,
      age20to39: 0.5,
      age65Plus: 0.1,
      foreign: null,
    });
  });
});
