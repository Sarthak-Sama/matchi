import { describe, expect, it } from "vitest";

import { aggregateCensus } from "./import-census.js";

const HEADER = "ward_code,name_ja,pop_total,pop_0_14,pop_20_39,pop_65_plus,pop_foreign";

function records(lines: string[]): Record<string, string>[] {
  const [header, ...rows] = [HEADER, ...lines].map((line) => line.split(","));
  return rows.map((row) => Object.fromEntries(row.map((cell, i) => [header![i]!, cell])));
}

describe("aggregateCensus", () => {
  const idByKey = new Map([["13113\u0000初台", "13113-hatsudai"]]);

  it("sums chome rows into one locality's shares and reports the unmatched row", () => {
    const { rows, unmatched } = aggregateCensus(
      records([
        "13113,初台１丁目,1000,100,400,200,50",
        "13113,初台2丁目,1000,200,300,100,150",
        "13113,どこにもない町,500,50,50,50,0",
      ]),
      idByKey,
    );
    expect(unmatched).toEqual(["13113 どこにもない町"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.localityId).toBe("13113-hatsudai");
    expect(rows[0]?.shares).toEqual([0.15, 0.35, 0.15, 0.1]);
  });
});
