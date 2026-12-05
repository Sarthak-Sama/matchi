import type { PoolClient } from "pg";

import { inChunks } from "../lib/chunks.js";
import { pointWKT } from "./geojson.js";
import type { ParsedLandPrice } from "./land-prices.js";
import type { ParsedRailLine } from "./rail-lines.js";
import { railLineIdFor } from "./rail-lines.js";
import type { MergedStationGroup } from "./station-merge.js";
import { applyStationRomanization } from "./station-names.js";
import type { ParsedStation } from "./stations.js";
import type { ParsedWard } from "./wards.js";
import type { ParsedZoningArea } from "./zoning.js";
import { removeStaleWards } from "./ward-removal.js";

export const MLIT_SOURCE = "mlit";
const LAND_PRICE_INSERT_CHUNK = 500;
const ZONING_INSERT_CHUNK = 250;

export interface UpsertWardsResult {
  readonly rowsWritten: number;

  readonly overwrittenDifferentSource: readonly string[];
}

export async function upsertWards(
  client: PoolClient,
  wards: readonly ParsedWard[],
  sourceUpdatedAt: Date | null,
): Promise<UpsertWardsResult> {
  const seenCodes = wards.map((w) => w.wardCode);

  const { rows: differentSourceRows } = await client.query<{ ward_code: string }>(
    `SELECT ward_code FROM wards WHERE ward_code = ANY($1::text[]) AND source IS DISTINCT FROM $2
     ORDER BY ward_code`,
    [seenCodes, MLIT_SOURCE],
  );
  const overwrittenDifferentSource = differentSourceRows.map((r) => r.ward_code);
  if (overwrittenDifferentSource.length > 0) {
    console.warn(
      `import:mlit — ${overwrittenDifferentSource.length} existing ward(s) with a different ` +
        `source will be overwritten: ${overwrittenDifferentSource.join(", ")}`,
    );
  }

  for (const w of wards) {
    await client.query(
      `INSERT INTO wards (ward_code, name_ja, name_en, geom, source, source_updated_at)
       VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromText($4), 4326), $5, $6)
       ON CONFLICT (ward_code) DO UPDATE SET
         name_ja = EXCLUDED.name_ja,
         name_en = EXCLUDED.name_en,
         geom = EXCLUDED.geom,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [w.wardCode, w.nameJa, w.nameEn, w.geomWKT, MLIT_SOURCE, sourceUpdatedAt],
    );
  }

  const { rows: staleRows } = await client.query<{ ward_code: string }>(
    `SELECT ward_code FROM wards WHERE source = $2 AND ward_code <> ALL($1::text[])`,
    [seenCodes, MLIT_SOURCE],
  );
  const staleCodes = staleRows.map((r) => r.ward_code);

  if (staleCodes.length > 0) {
    await removeStaleWards(client, staleCodes);
  }

  return { rowsWritten: wards.length, overwrittenDifferentSource };
}

export async function upsertStations(
  client: PoolClient,
  groups: readonly MergedStationGroup[],
  sourceUpdatedAt: Date | null,
): Promise<number> {
  const { groups: romanized, missing } = applyStationRomanization(groups);
  if (missing.length > 0) {
    console.warn(
      `import:mlit — no romanization for ${missing.length} station name(s), name_en left ` +
        `Japanese: ${missing.join(", ")}. Regenerate with pnpm build:station-romanization, ` +
        `or add them to scripts/src/import-mlit/station-romanization-model.json.`,
    );
  }
  for (const g of romanized) {
    await client.query(
      `INSERT INTO station_groups (station_group_id, name_ja, name_en, aliases, point, source, source_updated_at)
       VALUES ($1, $2, $3, '{}', ST_SetSRID(ST_GeomFromText($4), 4326), $5, $6)
       ON CONFLICT (station_group_id) DO UPDATE SET
         name_ja = EXCLUDED.name_ja,
         name_en = EXCLUDED.name_en,
         point = EXCLUDED.point,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [
        g.stationGroupId,
        g.nameJa,
        g.nameEn,
        pointWKT([g.lon, g.lat]),
        MLIT_SOURCE,
        sourceUpdatedAt,
      ],
    );
  }

  const seenSourceIds = groups.flatMap((g) => g.members.map((m) => m.sourceId));

  await client.query(
    `DELETE FROM station_source_refs WHERE source = $2 AND source_id <> ALL($1::text[])`,
    [seenSourceIds, MLIT_SOURCE],
  );

  for (const g of groups) {
    for (const m of g.members) {
      await client.query(
        `INSERT INTO station_source_refs (station_group_id, source, source_id, source_name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (source, source_id) DO UPDATE SET
           station_group_id = EXCLUDED.station_group_id,
           source_name = EXCLUDED.source_name`,
        [g.stationGroupId, MLIT_SOURCE, m.sourceId, m.nameJa],
      );
    }
  }

  const seenGroupIds = groups.map((g) => g.stationGroupId);

  await client.query(
    `DELETE FROM station_groups WHERE source = $2 AND station_group_id <> ALL($1::text[])`,
    [seenGroupIds, MLIT_SOURCE],
  );

  return groups.length;
}

export async function upsertRailLines(
  client: PoolClient,
  lines: readonly ParsedRailLine[],
  sourceUpdatedAt: Date | null,
): Promise<number> {
  for (const l of lines) {
    await client.query(
      `INSERT INTO rail_lines (rail_line_id, operator, name_ja, name_en, mode, geom, source, source_updated_at)
       VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_GeomFromText($6), 4326), $7, $8)
       ON CONFLICT (rail_line_id) DO UPDATE SET
         operator = EXCLUDED.operator,
         name_ja = EXCLUDED.name_ja,
         name_en = EXCLUDED.name_en,
         mode = EXCLUDED.mode,
         geom = EXCLUDED.geom,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [
        l.railLineId,
        l.operator,
        l.nameJa,
        l.nameEn ?? null,
        l.mode,
        l.geomWKT,
        MLIT_SOURCE,
        sourceUpdatedAt,
      ],
    );
  }

  const seenIds = lines.map((l) => l.railLineId);
  await client.query(
    `DELETE FROM rail_lines WHERE source = $2 AND rail_line_id <> ALL($1::text[])`,
    [seenIds, MLIT_SOURCE],
  );

  return lines.length;
}

export async function replaceLandPrices(
  client: PoolClient,
  rows: readonly ParsedLandPrice[],
  sourceUpdatedAt: Date | null,
): Promise<number> {
  await client.query(`DELETE FROM land_prices WHERE source = $1`, [MLIT_SOURCE]);
  await inChunks(rows, LAND_PRICE_INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO land_prices (point, price_yen_per_sqm, year, use_category, source, source_updated_at)
       SELECT ST_SetSRID(ST_GeomFromText(wkt), 4326), price, year, use_category, $5, $6
       FROM unnest($1::text[], $2::float8[], $3::int[], $4::text[]) AS x(wkt, price, year, use_category)`,
      [
        chunk.map((r) => pointWKT([r.lon, r.lat])),
        chunk.map((r) => r.priceYenPerSqm),
        chunk.map((r) => r.year),
        chunk.map((r) => r.useCategory ?? null),
        MLIT_SOURCE,
        sourceUpdatedAt,
      ],
    );
  });
  return rows.length;
}

export async function replaceZoning(
  client: PoolClient,
  rows: readonly ParsedZoningArea[],
  sourceUpdatedAt: Date | null,
): Promise<number> {
  await client.query(`DELETE FROM zoning_areas WHERE source = $1`, [MLIT_SOURCE]);
  await inChunks(rows, ZONING_INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO zoning_areas (category, is_residential, geom, source, source_updated_at)
       SELECT category, is_residential, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromText(wkt), 4326)), 3)), $4, $5
       FROM unnest($1::text[], $2::bool[], $3::text[]) AS x(category, is_residential, wkt)`,
      [
        chunk.map((r) => r.category),
        chunk.map((r) => r.isResidential),
        chunk.map((r) => r.geomWKT),
        MLIT_SOURCE,
        sourceUpdatedAt,
      ],
    );
  });
  return rows.length;
}

export async function assignWardCodes(
  client: PoolClient,
  table: "station_groups" | "land_prices",
): Promise<{ readonly withoutWard: number }> {
  await client.query(`UPDATE ${table} SET ward_code = NULL WHERE source = $1`, [MLIT_SOURCE]);
  await client.query(
    `UPDATE ${table} t SET ward_code = w.ward_code
     FROM wards w
     WHERE t.source = $1 AND ST_Contains(w.geom, t.point)`,
    [MLIT_SOURCE],
  );
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table} WHERE source = $1 AND ward_code IS NULL`,
    [MLIT_SOURCE],
  );
  return { withoutWard: Number(rows[0]?.count ?? "0") };
}

function railLineIdOf(station: ParsedStation): string | null {
  if (station.operator === undefined || station.lineNameJa === undefined) return null;
  return railLineIdFor(station.operator, station.lineNameJa);
}

/**
 * Rebuilds station_line_members from the merged groups. Lines that were not
 * imported into rail_lines (Shinkansen, lines outside Tokyo) are skipped.
 */
export async function replaceStationLineMembers(
  client: PoolClient,
  groups: readonly MergedStationGroup[],
): Promise<number> {
  const pairs = new Map<string, [string, string]>();
  for (const group of groups) {
    for (const member of group.members) {
      const railLineId = railLineIdOf(member);
      if (railLineId === null) continue;
      pairs.set(`${group.stationGroupId}\u0000${railLineId}`, [group.stationGroupId, railLineId]);
    }
  }
  const stationGroupIds = [...pairs.values()].map(([stationGroupId]) => stationGroupId);
  const railLineIds = [...pairs.values()].map(([, railLineId]) => railLineId);

  await client.query(`DELETE FROM station_line_members`);
  const { rowCount } = await client.query(
    `INSERT INTO station_line_members (station_group_id, rail_line_id)
     SELECT m.station_group_id, m.rail_line_id
     FROM unnest($1::text[], $2::text[]) AS m(station_group_id, rail_line_id)
     WHERE EXISTS (SELECT 1 FROM rail_lines rl WHERE rl.rail_line_id = m.rail_line_id)`,
    [stationGroupIds, railLineIds],
  );
  return rowCount ?? 0;
}
