import type { Pool } from "pg";

import type { GeoJSONFeature } from "../import-mlit/geojson.js";
import { TOKYO_WARD_NAME_EN } from "../import-mlit/wards.js";

const TOKYO_WARD_NAME_JA: Readonly<Record<string, string>> = {
  "13101": "千代田区",
  "13102": "中央区",
  "13103": "港区",
  "13104": "新宿区",
  "13105": "文京区",
  "13106": "台東区",
  "13107": "墨田区",
  "13108": "江東区",
  "13109": "品川区",
  "13110": "目黒区",
  "13111": "大田区",
  "13112": "世田谷区",
  "13113": "渋谷区",
  "13114": "中野区",
  "13115": "杉並区",
  "13116": "豊島区",
  "13117": "北区",
  "13118": "荒川区",
  "13119": "板橋区",
  "13120": "練馬区",
  "13121": "足立区",
  "13122": "葛飾区",
  "13123": "江戸川区",
};

export interface PlaceholderWard {
  readonly wardCode: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly ring: [number, number][];
}

const PLACEHOLDER_ORIGIN = { lon: 139.8, lat: 35.75 };
const PLACEHOLDER_SPACING_DEG = 0.005;
const PLACEHOLDER_SIDE_DEG = 0.004;

function placeholderRing(index: number): [number, number][] {
  const west = PLACEHOLDER_ORIGIN.lon + index * PLACEHOLDER_SPACING_DEG;
  const south = PLACEHOLDER_ORIGIN.lat;
  const east = west + PLACEHOLDER_SIDE_DEG;
  const north = south + PLACEHOLDER_SIDE_DEG;
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

export function placeholderWardsExcept(presentCodes: readonly string[]): PlaceholderWard[] {
  return Object.entries(TOKYO_WARD_NAME_EN)
    .filter(([wardCode]) => !presentCodes.includes(wardCode))
    .map(([wardCode, nameEn], index) => ({
      wardCode,
      nameEn,
      nameJa: TOKYO_WARD_NAME_JA[wardCode]!,
      ring: placeholderRing(index),
    }));
}

export function placeholderWardFeature(ward: PlaceholderWard): GeoJSONFeature {
  return {
    type: "Feature",
    properties: { N03_007: ward.wardCode, N03_004: ward.nameJa },
    geometry: { type: "Polygon", coordinates: [ward.ring] },
  };
}

export async function insertPlaceholderWards(
  pool: Pool,
  wards: readonly PlaceholderWard[],
): Promise<void> {
  for (const ward of wards) {
    await pool.query(
      `INSERT INTO wards (ward_code, name_ja, name_en, geom, source)
       VALUES ($1, $2, $3, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)), 'test')`,
      [
        ward.wardCode,
        ward.nameJa,
        ward.nameEn,
        JSON.stringify({ type: "Polygon", coordinates: [ward.ring] }),
      ],
    );
  }
}
