import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { PERIODS, summariseBuildingAge } from "../import-building-age.js";
import { decodeDemTile, hornSlopePct, TILE_SIZE } from "./dem.js";

/** A 256 px RGB PNG whose elevation (0.01 m units) is `value(x, y)`; filter 0 on every row. */
function demPng(value: (x: number, y: number) => number): Uint8Array {
  const raw = Buffer.alloc((TILE_SIZE * 3 + 1) * TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const v = value(x, y) >>> 0;
      const o = y * (TILE_SIZE * 3 + 1) + 1 + x * 3;
      raw[o] = (v >> 16) & 0xff;
      raw[o + 1] = (v >> 8) & 0xff;
      raw[o + 2] = v & 0xff;
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(TILE_SIZE, 0);
  ihdr.writeUInt32BE(TILE_SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("terrain", () => {
  it("reads a tile and measures the slope of a known ramp", () => {
    // Rises 10 cm per pixel eastward; a pixel is 4 m, so the slope is 0.1 / 4 = 2.5%.
    const tile = decodeDemTile(demPng((x) => x * 10));
    const at = (px: number, py: number) => tile[py * TILE_SIZE + px] ?? Number.NaN;
    expect(hornSlopePct(at, 100, 100, 2, 4)).toBeCloseTo(2.5, 1);
    // The nodata value (2^23) is NaN, and a slope touching it is NaN rather than 0.
    const holed = decodeDemTile(demPng((x, y) => (x === 101 && y === 100 ? 8_388_608 : 0)));
    expect(hornSlopePct((px, py) => holed[py * TILE_SIZE + px] ?? Number.NaN, 100, 100, 1, 4)).toBeNaN();
  });

  it("summarises building age: shares and an interpolated median year", () => {
    const counts = [100, 100, 100, 100, 300, 200, 100];
    expect(counts).toHaveLength(PERIODS.length);
    const row = summariseBuildingAge("13101", 1200, counts);
    expect(row.shareBefore1981).toBeCloseTo(0.2, 6);
    expect(row.shareSince2001).toBeCloseTo(0.6, 6);
    // Known total 1000, half 500: 400 below 2001, so 100 of 300 into the 2001-2010 period: 2001 + 10 / 3.
    expect(row.medianYearBuilt).toBeCloseTo(2004.3, 1);
  });
});
