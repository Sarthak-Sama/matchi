import { LAYOUTS } from "@tokyo/shared";
import type { AreaFeatures, CommuteErrorBand, LandTrendFields, ModelParams } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { fittedPriorsParam } from "./fitted-priors.js";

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
  schemaVersion?: number | null;
}

/** The area_features column set this code reads (AREA_FEATURES_SQL). A database on another version is logged, not refused. */
export const FEATURE_SCHEMA_VERSION = 2;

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

// The columns the engine reads (AreaFeatures), nothing else.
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

// Terrain (per locality) and building age (per ward), migration 0036. Their own query, not
// part of agent.area_features, so the view and its schema version are untouched.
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

/** Adds terrain and building age to the feature rows, in place. A missing row leaves the fields undefined. */
export function mergeTerrain(areas: AreaFeatures[], rows: readonly TerrainRow[]): void {
  const byId = new Map(rows.map((r) => [r.locality_id, r]));
  for (const area of areas) {
    const r = byId.get(area.locality_id);
    if (r === undefined) continue;
    area.slope_median_pct = r.slope_median_pct;
    area.slope_p90_pct = r.slope_p90_pct;
    area.elevation_median_m = r.elevation_median_m;
    area.relief_m = r.relief_m;
    area.building_median_year = r.building_median_year;
    area.building_share_before_1981 = r.building_share_before_1981;
    area.building_share_since_2001 = r.building_share_since_2001;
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
export function mergeLandTrend(areas: (AreaFeatures & LandTrendFields)[], rows: readonly LandTrendRow[]): void {
  const byId = new Map(rows.map((r) => [r.locality_id, r]));
  for (const area of areas) {
    const r = byId.get(area.locality_id);
    if (r === undefined) continue;
    area.land_change_1y_pct = r.change_1y_pct;
    area.land_change_5y_pct = r.change_5y_pct;
    area.land_change_10y_pct = r.change_10y_pct;
    area.land_trend_points = r.point_count;
    area.land_trend_farthest_m = r.farthest_point_m;
  }
}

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

interface RentBand {
  band_low_yen: number | null;
  band_high_yen: number | null;
  dwellings: number;
}

interface WardRentBand extends RentBand {
  ward_code: string;
}

interface CommuteErrorRow {
  confidence: string;
  n: number;
  mean_error_minutes: number;
  mae_minutes: number;
  p90_abs_error_minutes: number;
}

/** Tables the engine reads beyond model_params. All may be empty, and the engine then falls back to its constants. */
export type CalibrationTables = Pick<
  ModelParams,
  "commuteError" | "rentSpreadByWard"
>;

/**
 * Quantile of the rent distribution held in survey bands, interpolating inside
 * the band that holds it. The 0-yen and not-stated bands are skipped, and a
 * quantile in the open top band returns that band's lower bound.
 */
export function bandQuantile(bands: readonly RentBand[], q: number): number | null {
  const priced = bands
    .filter((b) => b.band_low_yen !== null && b.band_low_yen > 0)
    .sort((a, b) => a.band_low_yen! - b.band_low_yen!);
  const total = priced.reduce((sum, b) => sum + b.dwellings, 0);
  if (total <= 0) return null;
  let below = 0;
  for (const band of priced) {
    if (band.dwellings > 0 && below + band.dwellings >= q * total) {
      const low = band.band_low_yen!;
      if (band.band_high_yen === null) return low;
      return low + ((q * total - below) / band.dwellings) * (band.band_high_yen - low);
    }
    below += band.dwellings;
  }
  return null;
}

/** Per ward: 75th / 25th percentile rent. Wards whose bands give no usable ratio are left out. */
export function rentSpreadByWard(rows: readonly WardRentBand[]): Record<string, number> {
  const byWard = new Map<string, RentBand[]>();
  for (const row of rows) byWard.set(row.ward_code, [...(byWard.get(row.ward_code) ?? []), row]);
  const spread: Record<string, number> = {};
  for (const [ward, bands] of byWard) {
    const q25 = bandQuantile(bands, 0.25);
    const q75 = bandQuantile(bands, 0.75);
    if (q25 !== null && q75 !== null && q25 > 0) spread[ward] = q75 / q25;
  }
  return spread;
}

const CONFIDENCES = ["high", "medium", "low"] as const;

function commuteErrorByConfidence(
  rows: readonly CommuteErrorRow[],
): NonNullable<ModelParams["commuteError"]> {
  const byConfidence: Partial<Record<(typeof CONFIDENCES)[number], CommuteErrorBand>> = {};
  for (const row of rows) {
    const confidence = CONFIDENCES.find((c) => c === row.confidence);
    if (confidence === undefined) continue;
    byConfidence[confidence] = {
      n: Number(row.n),
      meanErrorMinutes: Number(row.mean_error_minutes),
      maeMinutes: Number(row.mae_minutes),
      p90AbsErrorMinutes: Number(row.p90_abs_error_minutes),
    };
  }
  return byConfidence;
}

/**
 * ModelParams mapping:
 *  - rentElasticity <- model_params row `rent_land_elasticity` (0.3555 locally).
 *    types.ts quotes 0.356, which is that value rounded.
 *  - layoutAreaSqm  <- LAYOUTS[id].midSqm for every layout id in shared/config/scoring.
 *  - rentClamp      <- model_params rows `rent_local_multiplier_min/max`, when both exist.
 *  - betaShare, tauShare <- model_params rows `evidence_beta_share`, `evidence_tau_share` (migration 0025), when present.
 * The other model_params rows (reach_decay_minutes, CI and R2 rows) are not read by the engine.
 */
export function toModelParams(
  rows: readonly { key: string; value: number }[],
  tables: CalibrationTables = {},
): ModelParams {
  const byKey = new Map(rows.map((row) => [row.key, Number(row.value)]));
  const elasticity = byKey.get("rent_land_elasticity");
  if (elasticity === undefined || !Number.isFinite(elasticity)) {
    throw new Error("loadFeatureStore: agent.model_params has no usable rent_land_elasticity row");
  }
  const layoutAreaSqm: Record<string, number> = {};
  for (const [id, layout] of Object.entries(LAYOUTS)) layoutAreaSqm[id] = layout.midSqm;
  const clampMin = byKey.get("rent_local_multiplier_min");
  const clampMax = byKey.get("rent_local_multiplier_max");
  const rentClamp =
    clampMin !== undefined &&
    clampMax !== undefined &&
    Number.isFinite(clampMin) &&
    Number.isFinite(clampMax)
      ? { rentClamp: [clampMin, clampMax] as const }
      : {};
  return {
    rentElasticity: elasticity,
    layoutAreaSqm,
    ...rentClamp,
    ...optionalParam("betaShare", byKey.get("evidence_beta_share")),
    ...optionalParam("tauShare", byKey.get("evidence_tau_share")),
    ...tables,
  };
}

function optionalParam<K extends keyof ModelParams>(key: K, value: number | undefined): Partial<Pick<ModelParams, K>> {
  return value !== undefined && Number.isFinite(value) ? ({ [key]: value } as Partial<Pick<ModelParams, K>>) : {};
}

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
  const [areaResult, paramResult, commentResult, commuteResult, bandResult, sourceRows, aliasRows, release, versionRows, terrainRows, landTrendRows] =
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
      rowsOrEmpty<TerrainRow>(pool, TERRAIN_SQL),
      rowsOrEmpty<LandTrendRow>(pool, LAND_TREND_SQL),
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
  mergeTerrain(areas, terrainRows);
  mergeLandTrend(areas, landTrendRows);
  areas.forEach((area, i) => areaIndex.set(area.locality_id, i));
  if (areaIndex.size !== areas.length) {
    throw new Error("loadFeatureStore: agent.area_features has duplicate locality_id values");
  }

  const columnComments: Record<string, string> = {};
  for (const row of commentResult.rows) {
    if (row.comment !== null) columnComments[row.column_name] = row.comment;
  }

  const params: ModelParams = {
    ...toModelParams(paramResult.rows, {
      commuteError: commuteErrorByConfidence(commuteResult.rows),
      rentSpreadByWard: rentSpreadByWard(bandResult.rows),
    }),
    ...fittedPriorsParam(),
  };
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
