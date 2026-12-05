import { describe, expect, it } from "vitest";

import { TOKYO_WARD_CODES } from "../import-rent/estat-api.js";
import { buildRentBands, parseMetaLabels, RENT_BANDS } from "./parse.js";
import type { EstatCell } from "./parse.js";

function meta(classObjects: unknown) {
  return { GET_META_INFO: { METADATA_INF: { CLASS_INF: { CLASS_OBJ: classObjects } } } };
}

describe("parseMetaLabels", () => {
  it("maps class codes to labels, whether the table lists one class or several", () => {
    const raw = meta([
      { "@id": "cat01", CLASS: { "@code": "0", "@name": "all" } },
      {
        "@id": "cat02",
        CLASS: [
          { "@code": "01", "@name": "0円" },
          { "@code": "02", "@name": "1～10,000円未満" },
        ],
      },
    ]);

    expect(parseMetaLabels(raw, "cat02", "T1")).toEqual(
      new Map([
        ["01", "0円"],
        ["02", "1～10,000円未満"],
      ]),
    );
    expect(parseMetaLabels(raw, "cat01", "T1")).toEqual(new Map([["0", "all"]]));
  });

  it("names the table when the class is missing", () => {
    expect(() => parseMetaLabels(meta([]), "cat02", "T1")).toThrow(
      "meta-T1.json has no class cat02",
    );
  });
});

describe("buildRentBands", () => {
  function cellsWithBandCount(count: number): EstatCell[] {
    return TOKYO_WARD_CODES.flatMap((area) => [
      { dims: { area, cat01: "0", cat02: "00" }, value: count * RENT_BANDS.length },
      ...RENT_BANDS.map((band) => ({
        dims: { area, cat01: "0", cat02: band.code },
        value: count,
      })),
    ]);
  }

  it("returns every band of every ward with the ward total", () => {
    const rows = buildRentBands(cellsWithBandCount(100));

    expect(rows).toHaveLength(TOKYO_WARD_CODES.length * RENT_BANDS.length);
    expect(rows[0]).toEqual({
      wardCode: TOKYO_WARD_CODES[0],
      bandCode: "01",
      low: 0,
      high: 1,
      dwellings: 100,
      wardTotal: 100 * RENT_BANDS.length,
    });
  });

  it("rejects a ward whose bands do not add up to its total", () => {
    const cells = cellsWithBandCount(100).map((cell) =>
      cell.dims["cat02"] === "00" ? { ...cell, value: cell.value + 10_000 } : cell,
    );

    expect(() => buildRentBands(cells)).toThrow(/bands sum to/);
  });
});
