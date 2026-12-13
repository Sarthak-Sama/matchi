import type {
  FactorEvidence,
  Importance,
  LifestyleAxisId,
  RentEstimateResult,
} from "@tokyo/shared";
import {
  factorEvidenceSchema,
  layoutSchema,
  mapLifestyleAxes,
  NEIGHBORHOOD_DEFAULT_LAYOUT,
  rentEstimateSchema,
  STATION_CATCHMENT_LABEL,
} from "@tokyo/shared";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../application.js";
import type { Config } from "../config.js";
import { rowsOf } from "../db.js";
import { ApiError } from "../errors.js";
import { scoreLifestyle } from "../domain/scoring.js";
import { assertDevResponseShape } from "./lib/dev-response-check.js";
import type { LifestyleMetricColumns } from "./lib/lifestyle-columns.js";
import {
  LIFESTYLE_SELECT_SQL,
  lifestyleMetricsOf,
  readLifestyleNormScores,
} from "./lib/lifestyle-columns.js";
import { readStoredRentInputs, recomputeRentForLayout } from "./lib/rent.js";
import type { StoredRentInputRow } from "./lib/rent.js";
import { parseOrThrow } from "./lib/validation.js";

const paramsSchema = z.object({ stationGroupId: z.string().min(1) }).strict();
const querySchema = z
  .object({ layout: layoutSchema.default(NEIGHBORHOOD_DEFAULT_LAYOUT) })
  .strict();

const NEUTRAL_PREFERENCES: Record<LifestyleAxisId, Importance> = mapLifestyleAxes(() => "medium");

const NEIGHBORHOOD_SQL = `
  SELECT
    sg.station_group_id AS "stationGroupId",
    sg.name_en AS "nameEn",
    sg.name_ja AS "nameJa",
    sg.aliases,
    sg.ward_code AS "wardCode",
    w.name_en AS "wardNameEn",
    w.name_ja AS "wardNameJa",
    ST_Y(sg.point) AS lat,
    ST_X(sg.point) AS lon,
    nm.rent_per_sqm_yen AS "rentPerSqmYen",
    nm.management_fee_yen AS "managementFeeYen",
    nm.land_price_multiplier AS "landPriceMultiplier",
    nm.land_price_point_count AS "landPricePointCount",
    nm.land_price_used_fallback AS "landPriceUsedFallback",
    nm.rent_source AS "rentSource",
    nm.rent_source_period AS "rentSourcePeriod",
    ${LIFESTYLE_SELECT_SQL},
    nm.derived_at AS "derivedAt",
    nm.source_dates AS "sourceDates",
    sa.radius_m AS "catchmentRadiusM",
    ST_AsGeoJSON(sa.geom) AS "catchmentGeoJson"
  FROM public.station_groups sg
  LEFT JOIN public.wards w ON w.ward_code = sg.ward_code
  LEFT JOIN public.neighborhood_metrics nm ON nm.station_group_id = sg.station_group_id
  LEFT JOIN public.station_areas sa ON sa.station_group_id = sg.station_group_id
  WHERE sg.station_group_id = $1
`;

interface NeighborhoodRow extends LifestyleMetricColumns, StoredRentInputRow {
  readonly stationGroupId: string;
  readonly nameEn: string;
  readonly nameJa: string;
  readonly aliases: string[];
  readonly wardCode: string | null;
  readonly wardNameEn: string | null;
  readonly wardNameJa: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly derivedAt: Date | null;
  readonly sourceDates: Record<string, string> | null;
  readonly catchmentRadiusM: number | null;
  readonly catchmentGeoJson: string | null;
}

interface NeighborhoodDetailResponse {
  readonly stationGroupId: string;
  readonly nameEn: string;
  readonly nameJa: string;
  readonly aliases: string[];
  readonly ward: {
    readonly wardCode: string;
    readonly nameEn: string;
    readonly nameJa: string;
  } | null;
  readonly centroid: { readonly lat: number; readonly lon: number };
  readonly catchment: {
    readonly radiusM: number | null;
    readonly label: string;
    readonly geoJson: unknown | null;
  };
  readonly rent: RentEstimateResult | null;
  readonly factors: readonly FactorEvidence[];
  readonly sourceDates: Record<string, string>;
  readonly derivedAt: string;
}

interface DerivedNeighborhood {
  readonly row: NeighborhoodRow;
  readonly derivedAt: Date;
  readonly normScores: NonNullable<ReturnType<typeof readLifestyleNormScores>>;
}

function requireDerivedNeighborhood(
  row: NeighborhoodRow | undefined,
  stationGroupId: string,
  log: FastifyBaseLogger,
): DerivedNeighborhood {
  const normScores = row === undefined ? null : readLifestyleNormScores(row);
  if (row !== undefined && normScores === null) {
    log.warn(
      { stationGroupId },
      "GET /v1/neighborhoods: excluding station with incomplete normalized lifestyle metrics — has `pnpm derive` been run since the last schema migration?",
    );
  }
  if (row === undefined || row.derivedAt === null || normScores === null) {
    throw new ApiError(
      404,
      "NEIGHBORHOOD_NOT_FOUND",
      `No derived neighborhood data for station "${stationGroupId}"`,
    );
  }
  return { row, derivedAt: row.derivedAt, normScores };
}

function wardOf(row: NeighborhoodRow): NeighborhoodDetailResponse["ward"] {
  if (row.wardCode === null || row.wardNameEn === null || row.wardNameJa === null) return null;
  return { wardCode: row.wardCode, nameEn: row.wardNameEn, nameJa: row.wardNameJa };
}

function catchmentOf(row: NeighborhoodRow): NeighborhoodDetailResponse["catchment"] {
  return {
    radiusM: row.catchmentRadiusM,
    label: STATION_CATCHMENT_LABEL,
    geoJson: row.catchmentGeoJson ? (JSON.parse(row.catchmentGeoJson) as unknown) : null,
  };
}

function neighborhoodFactors(derived: DerivedNeighborhood): readonly FactorEvidence[] {
  const lifestyle = lifestyleMetricsOf(derived.row, derived.normScores, derived.derivedAt);
  return scoreLifestyle(lifestyle, NEUTRAL_PREFERENCES).factors;
}

function assertDetailShape(
  config: Config,
  log: FastifyBaseLogger,
  body: NeighborhoodDetailResponse,
): void {
  assertDevResponseShape(
    config,
    log,
    z.array(factorEvidenceSchema),
    body.factors,
    "GET /v1/neighborhoods/:stationGroupId (factors)",
  );
  if (body.rent !== null) {
    assertDevResponseShape(
      config,
      log,
      rentEstimateSchema,
      body.rent,
      "GET /v1/neighborhoods/:stationGroupId (rent)",
    );
  }
}

export function registerNeighborhoodRoute(app: FastifyInstance, deps: AppDeps): void {
  app.get("/v1/neighborhoods/:stationGroupId", async (request, reply) => {
    const { stationGroupId } = parseOrThrow(paramsSchema, request.params);
    const { layout } = parseOrThrow(querySchema, request.query);

    const rows = await rowsOf<NeighborhoodRow>(deps.pool, NEIGHBORHOOD_SQL, [stationGroupId]);
    const derived = requireDerivedNeighborhood(rows[0], stationGroupId, request.log);
    const { row } = derived;

    const rentInputs = readStoredRentInputs(row);
    const rent =
      rentInputs === null
        ? null
        : recomputeRentForLayout(rentInputs, layout, new Date().getFullYear());
    if (rent === null) {
      request.log.warn(
        { stationGroupId },
        "GET /v1/neighborhoods: no rent estimate available (ward has no rent_stats row)",
      );
    }

    const body: NeighborhoodDetailResponse = {
      stationGroupId: row.stationGroupId,
      nameEn: row.nameEn,
      nameJa: row.nameJa,
      aliases: row.aliases,
      ward: wardOf(row),
      centroid: { lat: row.lat, lon: row.lon },
      catchment: catchmentOf(row),
      rent,
      factors: neighborhoodFactors(derived),
      sourceDates: row.sourceDates ?? {},
      derivedAt: derived.derivedAt.toISOString(),
    };

    assertDetailShape(deps.config, request.log, body);

    reply.status(200).send(body);
  });
}
