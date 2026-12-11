import { expectColumns } from "../lib/validate.js";
import type { RailMode } from "../stage-mlit/rail-mode.js";
import { RAIL_MODES } from "../stage-mlit/rail-mode.js";
import type { GeoJSONFeature } from "./geojson.js";
import { lineGeometryToMultiLineStringWKT, pickProperty, slug } from "./geojson.js";

export const MIN_RAIL_LINES_ROWS = 1;

const LINE_ID_KEYS = ["rail_line_id", "line_id"];
const OPERATOR_KEYS = ["N02_004", "operator"];
const NAME_JA_KEYS = ["N02_003", "name_ja", "line_name"];
const NAME_EN_KEYS = ["name_en"];
const MODE_KEYS = ["mode", "rail_mode"];

function isRailMode(value: string): value is RailMode {
  return (RAIL_MODES as readonly string[]).includes(value);
}

export interface ParsedRailLine {
  readonly railLineId: string;
  readonly operator: string;
  readonly nameJa: string;
  readonly nameEn?: string;
  readonly mode: RailMode;
  readonly geomWKT: string;
}

/** The id a line gets when its feature carries no explicit rail_line_id. */
export function railLineIdFor(operator: string, nameJa: string): string {
  return `mlit-${slug(operator)}-${slug(nameJa)}`;
}

export function parseRailLineFeature(feature: GeoJSONFeature, index: number): ParsedRailLine {
  const context = `rail-lines feature #${index}`;
  const properties = feature.properties ?? {};

  const canonical = {
    operator: pickProperty(properties, OPERATOR_KEYS),
    name_ja: pickProperty(properties, NAME_JA_KEYS),
    mode: pickProperty(properties, MODE_KEYS),
  };
  expectColumns(canonical, ["operator", "name_ja", "mode"], context);

  const operator = String(canonical.operator);
  const nameJa = String(canonical.name_ja);
  const mode = String(canonical.mode);

  if (!isRailMode(mode)) {
    throw new Error(
      `${context}: mode "${mode}" is not one of [${RAIL_MODES.join(", ")}]. Raw MLIT N02 ` +
        `data doesn't classify lines this way — pre-populate a "mode" property before importing.`,
    );
  }

  const nameEnRaw = pickProperty(properties, NAME_EN_KEYS);
  const nameEn = nameEnRaw !== undefined ? String(nameEnRaw) : undefined;

  const idRaw = pickProperty(properties, LINE_ID_KEYS);
  const railLineId = idRaw !== undefined ? String(idRaw) : railLineIdFor(operator, nameJa);

  const geomWKT = lineGeometryToMultiLineStringWKT(feature.geometry, context);

  return { railLineId, operator, nameJa, nameEn, mode, geomWKT };
}

export function parseRailLines(features: readonly GeoJSONFeature[]): ParsedRailLine[] {
  return features.map((feature, index) => parseRailLineFeature(feature, index));
}
