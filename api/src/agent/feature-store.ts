import type { AreaFeatures, LandTrendFields, ModelParams } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf, rowsOrEmptyIfMissing } from "../db.js";
import { fittedPriorsParam } from "./fitted-priors.js";
import { commuteErrorByConfidence, rentSpreadByWard, toModelParams } from "./model-params.js";
import type { CalibrationTables, CommuteErrorRow, WardRentBand } from "./model-params.js";

export interface FeatureStore {
  areas: AreaFeatures[];
  params: ModelParams;
  columnComments: Record<string, string>;
  areaIndex: Map<string, number>;
  sources: Record<string, FeatureSource>;
  aliases: LocalityAlias[];
  release: string | null;
  /** Highest row of agent.feature_schema_versions (migration 0034): the version of the area_features column set. Null before 0034. */
  schemaVersion: number | null;
}

/** The area_features column set this code reads (AREA_FEATURES_SQL). A database on another version is logged, not refused. */
const FEATURE_SCHEMA_VERSION = 2;

export function areaById(
  features: Pick<FeatureStore, "areas" | "areaIndex">,
  id: string,
): AreaFeatures | undefined {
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

const TERRAIN_SQL = `
  SELECT l.locality_id,
    t.slope_median_pct, t.slope_p90_pct, t.elevation_median_m, t.relief_m,
    b.median_year_built AS building_median_year,
    b.share_before_1981 AS building_share_before_1981,
    b.share_since_2001 AS building_share_since_2001
  FROM public.localities l
  LEFT JOIN public.locality_terrain t ON t.locality_id = l.locality_id
  LEFT JOIN public.ward_building_age b ON b.ward_code = l.ward_code
`;

type TerrainRow = Pick<
  AreaFeatures,
  | "slope_median_pct"
  | "slope_p90_pct"
  | "elevation_median_m"
  | "relief_m"
  | "building_median_year"
  | "building_share_before_1981"
  | "building_share_since_2001"
> & { locality_id: string };

function mergeTerrain(areas: AreaFeatures[], rows: readonly TerrainRow[]): void {
  const byId = new Map(rows.map((r) => [r.locality_id, r]));
  for (const area of areas) {
    const row = byId.get(area.locality_id);
    if (row !== undefined) Object.assign(area, row);
  }
}

// Land-price trend per locality, migration 0050. Also its own query, so a missing table or
// an unloaded import only leaves the field out.
const LAND_TREND_SQL = `
  SELECT locality_id, change_1y_pct, change_5y_pct, change_10y_pct, point_count, farthest_point_m
  FROM public.locality_land_trend
`;

interface LandTrendRow {
  locality_id: string;
  change_1y_pct: number | null;
  change_5y_pct: number | null;
  change_10y_pct: number | null;
  point_count: number;
  farthest_point_m: number;
}

/** Adds the land-price trend to the feature rows, in place. A locality without a row keeps the fields undefined. */
function mergeLandTrend(
  areas: (AreaFeatures & LandTrendFields)[],
  rows: readonly LandTrendRow[],
): void {
  const byId = new Map(rows.map((r) => [r.locality_id, r]));
  for (const area of areas) {
    const row = byId.get(area.locality_id);
    if (row === undefined) continue;
    area.land_change_1y_pct = row.change_1y_pct;
    area.land_change_5y_pct = row.change_5y_pct;
    area.land_change_10y_pct = row.change_10y_pct;
    area.land_trend_points = row.point_count;
    area.land_trend_farthest_m = row.farthest_point_m;
  }
}

const COLUMN_COMMENTS_SQL = `
  SELECT a.attname AS column_name, col_description(c.oid, a.attnum) AS comment
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'agent' AND c.relname = 'area_features'
    AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY a.attnum
`;

interface FeatureSourceRow extends FeatureSource {
  feature: string;
}

export function featureSources(rows: readonly FeatureSourceRow[]): Record<string, FeatureSource> {
  return Object.fromEntries(
    rows.map((r) => [
      r.feature,
      { source: r.source, vintage: r.vintage, confidence: r.confidence },
    ]),
  );
}

export async function loadLatestRelease(pool: DbPool): Promise<string | null> {
  const rows = await rowsOrEmptyIfMissing<{ id: string }>(pool, RELEASE_SQL);
  return rows[0]?.id ?? null;
}

export async function loadModelParams(
  pool: DbPool,
  tables: CalibrationTables = {},
): Promise<ModelParams> {
  return toModelParams(
    await rowsOf<{ key: string; value: number }>(pool, MODEL_PARAMS_SQL),
    tables,
  );
}

export async function loadFeatureStore(pool: DbPool): Promise<FeatureStore> {
  const [
    areas,
    commentRows,
    commuteRows,
    bandRows,
    sourceRows,
    aliasRows,
    release,
    versionRows,
    terrainRows,
    landTrendRows,
  ] = await Promise.all([
    rowsOf<AreaFeatures>(pool, AREA_FEATURES_SQL),
    rowsOf<{ column_name: string; comment: string | null }>(pool, COLUMN_COMMENTS_SQL),
    rowsOf<CommuteErrorRow>(pool, COMMUTE_ERROR_SQL),
    rowsOf<WardRentBand>(pool, RENT_BANDS_SQL),
    rowsOrEmptyIfMissing<FeatureSourceRow>(pool, FEATURE_SOURCES_SQL),
    rowsOrEmptyIfMissing<{ alias_key: string; alias: string; locality_id: string }>(
      pool,
      ALIASES_SQL,
    ),
    loadLatestRelease(pool),
    rowsOrEmptyIfMissing<{ version: number | null }>(pool, SCHEMA_VERSION_SQL),
    rowsOrEmptyIfMissing<TerrainRow>(pool, TERRAIN_SQL),
    rowsOrEmptyIfMissing<LandTrendRow>(pool, LAND_TREND_SQL),
  ]);
  const schemaVersion = versionRows[0]?.version ?? null;
  if (schemaVersion !== null && schemaVersion !== FEATURE_SCHEMA_VERSION) {
    console.warn(
      `loadFeatureStore: agent.area_features is schema version ${String(schemaVersion)}, this code reads ${String(FEATURE_SCHEMA_VERSION)}`,
    );
  }

  if (areas.length === 0) {
    throw new Error("loadFeatureStore: agent.area_features returned no rows");
  }
  const areaIndex = new Map<string, number>();
  mergeTerrain(areas, terrainRows);
  mergeLandTrend(areas, landTrendRows);
  areas.forEach((area, i) => areaIndex.set(area.locality_id, i));
  if (areaIndex.size !== areas.length) {
    throw new Error("loadFeatureStore: agent.area_features has duplicate locality_id values");
  }

  const columnComments: Record<string, string> = {};
  for (const row of commentRows) {
    if (row.comment !== null) columnComments[row.column_name] = row.comment;
  }

  const params: ModelParams = {
    ...(await loadModelParams(pool, {
      commuteError: commuteErrorByConfidence(commuteRows),
      rentSpreadByWard: rentSpreadByWard(bandRows),
    })),
    ...fittedPriorsParam(),
  };
  return {
    areas,
    params,
    columnComments,
    areaIndex,
    sources: featureSources(sourceRows),
    aliases: aliasRows.map((r) => ({
      aliasKey: r.alias_key,
      alias: r.alias,
      localityId: r.locality_id,
    })),
    release,
    schemaVersion,
  };
}
