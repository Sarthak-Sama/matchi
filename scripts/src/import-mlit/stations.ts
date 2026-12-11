import { expectColumns } from "../lib/validate.js";
import type { GeoJSONFeature } from "./geojson.js";
import { pickProperty, pointGeometryToLonLat } from "./geojson.js";

export const MIN_STATIONS_ROWS = 1;

const STATION_ID_KEYS = ["station_id", "id", "N02_005c"];
const NAME_JA_KEYS = ["N02_005", "name_ja", "station_name"];
const NAME_EN_KEYS = ["N02_005e", "name_en"];
const OPERATOR_KEYS = ["N02_004", "operator"];
const LINE_NAME_KEYS = ["N02_003", "line_name"];

export interface ParsedStation {
  readonly sourceId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly lon: number;
  readonly lat: number;
  readonly operator?: string;
  readonly lineNameJa?: string;
}

export function parseStationFeature(feature: GeoJSONFeature, index: number): ParsedStation {
  const context = `stations feature #${index}`;
  const properties = feature.properties ?? {};

  const nameJaRaw = pickProperty(properties, NAME_JA_KEYS);
  expectColumns({ name_ja: nameJaRaw }, ["name_ja"], context);
  const nameJa = String(nameJaRaw);

  const nameEnRaw = pickProperty(properties, NAME_EN_KEYS);
  const nameEn = nameEnRaw !== undefined ? String(nameEnRaw) : nameJa;

  const idRaw = pickProperty(properties, STATION_ID_KEYS);
  const sourceId = idRaw !== undefined ? String(idRaw) : `mlit-station-${index}`;

  const [lon, lat] = pointGeometryToLonLat(feature.geometry, context);

  const operator = pickProperty(properties, OPERATOR_KEYS);
  const lineNameJa = pickProperty(properties, LINE_NAME_KEYS);

  return {
    sourceId,
    nameJa,
    nameEn,
    lon,
    lat,
    ...(operator !== undefined && { operator: String(operator) }),
    ...(lineNameJa !== undefined && { lineNameJa: String(lineNameJa) }),
  };
}

export function parseStations(features: readonly GeoJSONFeature[]): ParsedStation[] {
  return features.map((feature, index) => parseStationFeature(feature, index));
}
