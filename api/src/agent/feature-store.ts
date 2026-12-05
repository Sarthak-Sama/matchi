import type { AreaFeatures, ModelParams } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { commuteErrorByConfidence, rentSpreadByWard, toModelParams } from "./model-params.js";
import type { CommuteErrorRow, WardRentBand } from "./model-params.js";

export interface FeatureStore {
  /** One row per locality, ordered by locality_id. Anchor-time vectors align to this order. */
  areas: AreaFeatures[];
  params: ModelParams;
  /** Column name -> COMMENT from agent.area_features (pg col_description). */
  columnComments: Record<string, string>;
  /** locality_id -> index into `areas`. */
  areaIndex: Map<string, number>;
  /** feature (engine key, rent, commute, census) -> where it comes from and how far to trust it. Empty before migration 0029. */
  sources: Record<string, FeatureSource>;
  /** Colloquial names for localities (public.locality_aliases). Empty before migration 0031. */
  aliases: LocalityAlias[];
  /** Id of the latest data release (public.data_releases); null before migration 0032 or when none is recorded. */
  release: string | null;
  /** Highest row of agent.feature_schema_versions (migration 0034): the version of the area_features column set. Null before 0034. */
  schemaVersion: number | null;
}

/** The area_features column set this code reads (AREA_FEATURES_SQL). A database on another version is logged, not refused. */
const FEATURE_SCHEMA_VERSION = 2;

export function areaById(features: Pick<FeatureStore, "areas" | "areaIndex">, id: string): AreaFeatures | undefined {
  const index = features.areaIndex.get(id);
  return index === undefined ? undefined : features.areas[index];
}

export interface FeatureSource {
  source: string;
  vintage: string | null;
  confidence: "high" | "medium" | "low";
}

export interface LocalityAlias {
  aliasKey: string;
  alias: string;
  localityId: string;
}

const AREA_FEATURES_SQL = `
  SELECT
    locality_id, name_en, name_ja, ward_code, ward_name_en, ward_name_ja, lat, lon,
    rent_per_sqm_yen, management_fee_yen, land_price_used_fallback,
    land_value_yen_per_sqm, land_value_nearest_m,
    supermarket_count, restaurant_count, cafe_count, convenience_count,
    cuisine_variety_count, late_night_count, health_count,
    green_space_share, residential_zoning_share, road_rail_exposure_share,
    bar_count, line_count, reach_restaurant, nearest_station_walk_min, access_confidence, population,
    quake_rank, flood_share, crime_per_1k, safety_score,
    nearest_station_name_ja, nearest_station_name_en, rent_market_refs,
    population_density_per_km2, persons_per_household, fire_rank,
    daycare_count, school_primary_count, school_secondary_count, hospital_count,
    library_count, gym_count, late_night_coverage,
    share_age_0_14, share_age_20_39, share_age_65_plus, share_foreign
  FROM agent.area_features
  ORDER BY locality_id
`;

const MODEL_PARAMS_SQL = `SELECT key, value FROM agent.model_params`;

const COMMUTE_ERROR_SQL = `
  SELECT confidence, n, mean_error_minutes, mae_minutes, p90_abs_error_minutes
  FROM agent.commute_error_model
`;

const RENT_BANDS_SQL = `
  SELECT ward_code, band_low_yen, band_high_yen, dwellings
  FROM agent.ward_rent_bands
  WHERE period = (SELECT max(period) FROM agent.ward_rent_bands)
`;

const FEATURE_SOURCES_SQL = `
  SELECT feature, source, vintage, confidence FROM agent.feature_sources
`;

const ALIASES_SQL = `
  SELECT alias_key, alias, locality_id FROM public.locality_aliases ORDER BY alias_key, alias
`;

const RELEASE_SQL = `SELECT id FROM public.data_releases ORDER BY created_at DESC LIMIT 1`;

const SCHEMA_VERSION_SQL = `SELECT max(version)::int AS version FROM agent.feature_schema_versions`;

const UNDEFINED_TABLE = "42P01";

const COLUMN_COMMENTS_SQL = `
  SELECT a.attname AS column_name, col_description(c.oid, a.attnum) AS comment
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'agent' AND c.relname = 'area_features'
    AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY a.attnum
`;

/** Rows of a query on a table a later migration adds; empty when the table does not exist yet. */
async function rowsOrEmpty<Row>(pool: DbPool, sql: string): Promise<Row[]> {
  try {
    return ((await pool.query(sql)) as { rows: Row[] }).rows;
  } catch (err) {
    if ((err as { code?: string }).code === UNDEFINED_TABLE) return [];
    throw err;
  }
}

interface FeatureSourceRow extends FeatureSource {
  feature: string;
}

export function featureSources(rows: readonly FeatureSourceRow[]): Record<string, FeatureSource> {
  return Object.fromEntries(
    rows.map((r) => [r.feature, { source: r.source, vintage: r.vintage, confidence: r.confidence }]),
  );
}

/** Id of the latest data release, or null before migration 0032 or when none is recorded. */
export async function loadLatestRelease(pool: DbPool): Promise<string | null> {
  const rows = await rowsOrEmpty<{ id: string }>(pool, RELEASE_SQL);
  return rows[0]?.id ?? null;
}

export async function loadFeatureStore(pool: DbPool): Promise<FeatureStore> {
  const [areaResult, paramResult, commentResult, commuteResult, bandResult, sourceRows, aliasRows, release, versionRows] =
    await Promise.all([
      pool.query(AREA_FEATURES_SQL) as Promise<{ rows: AreaFeatures[] }>,
      pool.query(MODEL_PARAMS_SQL) as Promise<{ rows: { key: string; value: number }[] }>,
      pool.query(COLUMN_COMMENTS_SQL) as Promise<{
        rows: { column_name: string; comment: string | null }[];
      }>,
      pool.query(COMMUTE_ERROR_SQL) as Promise<{ rows: CommuteErrorRow[] }>,
      pool.query(RENT_BANDS_SQL) as Promise<{ rows: WardRentBand[] }>,
      rowsOrEmpty<FeatureSourceRow>(pool, FEATURE_SOURCES_SQL),
      rowsOrEmpty<{ alias_key: string; alias: string; locality_id: string }>(pool, ALIASES_SQL),
      loadLatestRelease(pool),
      rowsOrEmpty<{ version: number | null }>(pool, SCHEMA_VERSION_SQL),
    ]);
  const schemaVersion = versionRows[0]?.version ?? null;
  if (schemaVersion !== null && schemaVersion !== FEATURE_SCHEMA_VERSION) {
    console.warn(
      `loadFeatureStore: agent.area_features is schema version ${String(schemaVersion)}, this code reads ${String(FEATURE_SCHEMA_VERSION)}`,
    );
  }

  const areas = areaResult.rows;
  if (areas.length === 0) {
    throw new Error("loadFeatureStore: agent.area_features returned no rows");
  }
  const areaIndex = new Map<string, number>();
  areas.forEach((area, i) => areaIndex.set(area.locality_id, i));
  if (areaIndex.size !== areas.length) {
    throw new Error("loadFeatureStore: agent.area_features has duplicate locality_id values");
  }

  const columnComments: Record<string, string> = {};
  for (const row of commentResult.rows) {
    if (row.comment !== null) columnComments[row.column_name] = row.comment;
  }

  const params = toModelParams(paramResult.rows, {
    commuteError: commuteErrorByConfidence(commuteResult.rows),
    rentSpreadByWard: rentSpreadByWard(bandResult.rows),
  });
  return {
    areas,
    params,
    columnComments,
    areaIndex,
    sources: featureSources(sourceRows),
    aliases: aliasRows.map((r) => ({ aliasKey: r.alias_key, alias: r.alias, localityId: r.locality_id })),
    release,
    schemaVersion,
  };
}
