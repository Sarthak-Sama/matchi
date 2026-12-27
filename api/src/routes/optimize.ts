import type { Candidate } from "../domain/scoring.js";
import { applyHardFilters, rankCandidates, scoreCandidate } from "../domain/scoring.js";
import type { OptimizationRequest, OptimizeResponse, TransitGraphs } from "@tokyo/shared";
import {
  MAX_DESTINATION_WALK_M,
  optimizationRequestSchema,
  optimizeResponseSchema,
  RESULTS_LIMIT,
  reverseDijkstra,
} from "@tokyo/shared";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";

import type { AppDeps } from "../application.js";
import { RATE_LIMIT_WINDOW } from "../config.js";
import { ApiError } from "../errors.js";
import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import { resolvePeriod } from "../domain/transit/period.js";
import { findAccessStations } from "./lib/access-stations.js";
import type { BuildCandidateContext, CandidateRow, Destination } from "./lib/candidates.js";
import { buildCandidate, CANDIDATES_SQL } from "./lib/candidates.js";
import { loadLatestSuccessfulImportRuns } from "./lib/data-vintages.js";
import { buildRentModel, loadRentModelParams } from "./lib/rent.js";
import { assertDevResponseShape } from "./lib/dev-response-check.js";
import type { NameLookups } from "./lib/station-names.js";
import { loadNameLookups } from "./lib/station-names.js";
import { parseOrThrow } from "./lib/validation.js";

async function resolveDestinationSeeds(
  pool: DbPool,
  body: OptimizationRequest,
  nameLookups: NameLookups,
): Promise<Destination> {
  if (body.destinationPoint) {
    const seeds = await findAccessStations(pool, body.destinationPoint);
    if (seeds.length === 0) {
      throw new ApiError(
        400,
        "NO_ACCESS_STATIONS",
        `No station in our data is within ${String(MAX_DESTINATION_WALK_M)} m of the destination ` +
          `point (${String(body.destinationPoint.lat)}, ${String(body.destinationPoint.lon)}), ` +
          `so we cannot estimate a rail commute to it. If you expected a station here, the ` +
          `station data may be incomplete for this area rather than the area being unserved.`,
      );
    }
    return { seeds, point: body.destinationPoint };
  }

  const destinationStationGroupId = body.destinationStationGroupId;
  if (
    destinationStationGroupId === undefined ||
    !nameLookups.stationNames.has(destinationStationGroupId)
  ) {
    throw new ApiError(
      404,
      "STATION_NOT_FOUND",
      `Unknown destination station "${String(destinationStationGroupId)}"`,
    );
  }

  const [point] = await rowsOf<{ lat?: number; lon?: number }>(
    pool,
    `SELECT ST_Y(point) AS lat, ST_X(point) AS lon FROM public.destination_stations WHERE station_group_id = $1`,
    [destinationStationGroupId],
  );
  return {
    seeds: [{ node: destinationStationGroupId, walkMinutes: 0 }],
    point:
      point?.lat !== undefined && point.lon !== undefined
        ? { lat: point.lat, lon: point.lon }
        : null,
  };
}

function assertGraphLoaded(graphs: TransitGraphs): void {
  if (graphs.peak.nodes.size === 0 && graphs.offpeak.nodes.size === 0) {
    throw new ApiError(
      503,
      "GRAPH_UNAVAILABLE",
      "The transit graph has not been loaded yet — no commute estimates are available.",
    );
  }
}

function buildCandidates(
  rows: readonly CandidateRow[],
  context: BuildCandidateContext,
  log: FastifyBaseLogger,
): Candidate[] {
  const candidates: Candidate[] = [];
  for (const row of rows) {
    const candidate = buildCandidate(row, context);
    if (candidate) candidates.push(candidate);
  }

  const everyRowLackedLifestyleMetrics =
    rows.length > 0 && context.exclusionCounts.missingLifestyleMetrics === rows.length;
  if (candidates.length === 0 && everyRowLackedLifestyleMetrics) {
    log.error(
      { rowsConsidered: rows.length },
      "POST /v1/optimize: every candidate was excluded for incomplete normalized lifestyle metrics — has `pnpm derive` been run since the last schema migration?",
    );
  }
  return candidates;
}

async function loadDataVintages(pool: DbPool): Promise<OptimizeResponse["dataVintages"]> {
  const latestRuns = await loadLatestSuccessfulImportRuns(pool);
  return latestRuns.map((run) => ({
    source: run.source,
    sourceUpdatedAt: run.sourceUpdatedAt,
    importedAt: run.importedAt,
  }));
}

export function registerOptimizeRoute(app: FastifyInstance, deps: AppDeps): void {
  const routeOptions = {
    config: {
      rateLimit: {
        max: deps.config.RATE_LIMIT_OPTIMIZE_MAX,
        timeWindow: RATE_LIMIT_WINDOW,
      },
    },
  };

  app.post("/v1/optimize", routeOptions, async (request, reply) => {
    const body: OptimizationRequest = parseOrThrow(optimizationRequestSchema, request.body);
    assertGraphLoaded(deps.graphs);

    const [nameLookups, candidateRows, rentModelParams] = await Promise.all([
      loadNameLookups(deps.pool),
      rowsOf<CandidateRow>(deps.pool, CANDIDATES_SQL),
      loadRentModelParams(deps.pool),
    ]);
    const rentModel = buildRentModel(rentModelParams, candidateRows);

    const destination = await resolveDestinationSeeds(deps.pool, body, nameLookups);

    const graph =
      resolvePeriod(body.arrivalTime) === "peak" ? deps.graphs.peak : deps.graphs.offpeak;
    const candidates = buildCandidates(
      candidateRows,
      {
        dijkstraResult: reverseDijkstra(graph, destination.seeds),
        destination,
        layout: body.layout,
        rentModel,
        currentYear: new Date().getFullYear(),
        nameLookups,
        log: request.log,
        exclusionCounts: { missingLifestyleMetrics: 0 },
      },
      request.log,
    );

    const { feasible, diagnostics } = applyHardFilters(candidates, body);
    const scored = feasible.map((candidate) => scoreCandidate(candidate, body));
    const results = rankCandidates(scored).slice(0, RESULTS_LIMIT);

    const responseBody: OptimizeResponse = {
      results,
      diagnostics,
      request: body,
      dataVintages: await loadDataVintages(deps.pool),
    };

    assertDevResponseShape(
      deps.config,
      request.log,
      optimizeResponseSchema,
      responseBody,
      "POST /v1/optimize",
    );

    reply.status(200).send(responseBody);
  });
}
