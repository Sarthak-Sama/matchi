import { readFile } from "node:fs/promises";

import { expectRowCount } from "../lib/validate.js";
import type { GeoJSONFeature } from "./geojson.js";
import { parseFeatureCollection } from "./geojson.js";

interface LoadFeaturesOptions<T> {
  readonly label: string;
  readonly path: string;
  readonly min: number;
  readonly parse: (features: readonly GeoJSONFeature[]) => T;
}

export async function loadFeatures<T>(options: LoadFeaturesOptions<T>): Promise<T> {
  const { label, path, min, parse } = options;
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(
      `import:mlit — ${label} file is missing at ${path}. Run pnpm data:prepare first.`,
      {
        cause: error,
      },
    );
  }
  const features = parseFeatureCollection(raw, label);
  expectRowCount(features.length, { min, label });
  return parse(features);
}
