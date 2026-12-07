// Fills locality_town_codes from the boundary file: each polygon's KEY_CODE is cut to its 9-digit
// town part and mapped to the locality it was grouped into. Run it after import:localities.
import type { PoolClient } from "pg";

import {
  groupLocalityFeatures,
  localityId,
  normalizeLocalityName,
  readLocalityFeatures,
} from "./import-localities.js";
import type { GeoJsonFeature } from "./import-localities.js";
import { DEFAULT_WRITE_CHUNK, inChunks } from "./lib/chunks.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import type { ImportResult } from "./lib/import-run.js";

const DEFAULT_FILE = "data/localities.geojson";
const SOURCE = "estat-boundaries";
const VINTAGE = "2020";

export interface TownCodeMap {
  readonly map: Map<string, string>;
  /** Codes whose polygons belong to two localities (for example 多摩川河川敷 upstream and downstream); left out. */
  readonly ambiguous: string[];
}

export function townCodeMap(features: readonly GeoJsonFeature[]): TownCodeMap {
  const wardCodes = new Set([...groupLocalityFeatures(features).values()].map((g) => g.wardCode));
  const map = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const feature of features) {
    const keyCode = String(feature.properties?.["KEY_CODE"] ?? "");
    const rawName = String(feature.properties?.["S_NAME"] ?? "");
    const wardCode = keyCode.slice(0, 5);
    // 9 digits for a town without chome, 11 with the 2-digit chome suffix.
    if (!/^13[0-9]{7}([0-9]{2})?$/.test(keyCode) || !wardCodes.has(wardCode)) continue;
    const name = normalizeLocalityName(rawName);
    if (!name) continue;
    const town = keyCode.slice(0, 9);
    const id = localityId(wardCode, name);
    const previous = map.get(town);
    if (previous !== undefined && previous !== id) ambiguous.add(town);
    map.set(town, id);
  }
  for (const town of ambiguous) map.delete(town);
  return { map, ambiguous: [...ambiguous].sort() };
}

export interface ImportTownCodesArgs {
  readonly file: string;
}

async function runTownCodeImport(
  client: PoolClient,
  args: ImportTownCodesArgs,
): Promise<ImportResult> {
  const { map, ambiguous } = townCodeMap(await readLocalityFeatures(args.file));
  const { rows: known } = await client.query<{
    locality_id: string;
    name_ja: string;
    ward_code: string;
  }>("SELECT locality_id, name_ja, ward_code FROM localities");
  const knownIds = new Set(known.map((r) => r.locality_id));
  const entries = [...map].filter(([, id]) => knownIds.has(id));
  const coveredIds = new Set(entries.map(([, id]) => id));
  const uncovered = known.filter((r) => !coveredIds.has(r.locality_id));

  await client.query("DELETE FROM locality_town_codes");
  await inChunks(entries, DEFAULT_WRITE_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO locality_town_codes (town_code, locality_id, source, vintage)
       SELECT code, id, $3, $4 FROM unnest($1::text[], $2::text[]) AS t(code, id)`,
      [chunk.map(([code]) => code), chunk.map(([, id]) => id), SOURCE, VINTAGE],
    );
  });
  console.log(
    `import:town-codes — ${entries.length} codes for ${coveredIds.size} of ${known.length} localities` +
      ` (${map.size - entries.length} codes had no locality row)`,
  );
  if (ambiguous.length > 0)
    console.warn(
      `import:town-codes — ${ambiguous.length} ambiguous codes skipped (${ambiguous.join(", ")})`,
    );
  if (uncovered.length > 0) {
    const examples = uncovered
      .slice(0, 20)
      .map((r) => `${r.ward_code} ${r.name_ja}`)
      .join(", ");
    console.warn(
      `import:town-codes — ${uncovered.length} localities without a code (e.g. ${examples})`,
    );
  }
  return { rowsImported: entries.length };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:town-codes",
  commandExample: "pnpm import:town-codes",
  parseArgs: (argv): ImportTownCodesArgs => ({
    file: parseFlagValue(argv, "--file") ?? DEFAULT_FILE,
  }),
  source: () => "town-codes",
  run: runTownCodeImport,
});
