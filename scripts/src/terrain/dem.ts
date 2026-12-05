// GSI elevation tiles (標高タイル, dem5a_png): a 256 px PNG per web-mercator tile,
// elevation in the RGB value x = 65536 R + 256 G + B, metres = 0.01 x for
// x < 2^23, nodata for x = 2^23, and 0.01 (x - 2^24) below that.
// Source: https://maps.gsi.go.jp/development/demtile.html (国土地理院).
import { decodePng } from "./png.js";

export const DEM_ZOOM = 15;
export const TILE_SIZE = 256;
export const DEM_URL = "https://cyberjapandata.gsi.go.jp/xyz/dem5a_png";

const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

/** Global pixel coordinates (x east, y south) of a lon/lat at the DEM zoom. */
export function lonLatToPixel(lon: number, lat: number, z: number = DEM_ZOOM): { x: number; y: number } {
  const n = 2 ** z * TILE_SIZE;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

export function pixelToLonLat(px: number, py: number, z: number = DEM_ZOOM): { lon: number; lat: number } {
  const n = 2 ** z * TILE_SIZE;
  const lon = (px / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
  return { lon, lat };
}

/** Ground size of one pixel in metres at a latitude. */
export function pixelMetres(lat: number, z: number = DEM_ZOOM): number {
  return (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (2 ** z * TILE_SIZE);
}

export function tileUrl(x: number, y: number, z: number = DEM_ZOOM): string {
  return `${DEM_URL}/${String(z)}/${String(x)}/${String(y)}.png`;
}

/** Elevation in metres for each pixel of a tile; NaN where the tile has no data. */
export function decodeDemTile(png: Uint8Array): Float32Array {
  const img = decodePng(png);
  if (img.width !== TILE_SIZE || img.height !== TILE_SIZE) throw new Error("decodeDemTile: unexpected tile size");
  const out = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let i = 0; i < out.length; i++) {
    const o = i * img.channels;
    const x = img.data[o]! * 65536 + img.data[o + 1]! * 256 + img.data[o + 2]!;
    out[i] = x === 8_388_608 ? Number.NaN : x < 8_388_608 ? x * 0.01 : (x - 16_777_216) * 0.01;
  }
  return out;
}

/**
 * Slope in percent (rise over run x 100) at a pixel, Horn's 3 x 3 method on
 * neighbours `step` pixels away. NaN when any of the 9 cells has no data.
 */
export function hornSlopePct(
  elevation: (px: number, py: number) => number,
  px: number,
  py: number,
  step: number,
  pixelSizeM: number,
): number {
  const z1 = elevation(px - step, py - step);
  const z2 = elevation(px, py - step);
  const z3 = elevation(px + step, py - step);
  const z4 = elevation(px - step, py);
  const z6 = elevation(px + step, py);
  const z7 = elevation(px - step, py + step);
  const z8 = elevation(px, py + step);
  const z9 = elevation(px + step, py + step);
  const dzdx = (z3 + 2 * z6 + z9 - (z1 + 2 * z4 + z7)) / (8 * step * pixelSizeM);
  const dzdy = (z7 + 2 * z8 + z9 - (z1 + 2 * z2 + z3)) / (8 * step * pixelSizeM);
  return Math.hypot(dzdx, dzdy) * 100;
}

/** Point in a polygon with holes (even-odd rule); rings are arrays of [lon, lat]. */
export function pointInRings(x: number, y: number, rings: readonly (readonly (readonly number[])[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i]![0]!;
      const yi = ring[i]![1]!;
      const xj = ring[j]![0]!;
      const yj = ring[j]![1]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Linear-interpolated quantile of a sorted array. */
export function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
