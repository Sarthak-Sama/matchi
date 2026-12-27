import type {
  Anchor,
  AnchorTimes,
  AreaFeatures,
  ComputeAnchorTimes,
  DijkstraSeed,
  RefusedAnchor,
  TransitGraphs,
} from "@tokyo/shared";
import { MAX_DESTINATION_WALK_M, reverseDijkstra } from "@tokyo/shared";

import { ApiError } from "../errors.js";
import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import type { Destination, LocalitySample } from "../routes/lib/candidates.js";
import { localityCommute } from "../routes/lib/candidates.js";
import { findAccessStations } from "../routes/lib/access-stations.js";
import type { NameLookups } from "../routes/lib/station-names.js";

export interface AnchorTimesDeps {
  pool: DbPool;
  graphs: TransitGraphs;
}

const NO_LOOKUPS: NameLookups = { stationNames: new Map(), lineNames: new Map() };

const SAMPLES_SELECT = `
  SELECT
    ls.locality_id AS "localityId",
    ls.sample_number AS "sampleNumber",
    ST_Y(ls.point) AS lat,
    ST_X(ls.point) AS lon,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stationGroupId', lss.station_group_id,
        'walkMinutes', lss.walk_minutes,
        'rank', lss.station_rank) ORDER BY lss.station_rank)
      FROM public.locality_sample_stations lss
      WHERE lss.locality_id = ls.locality_id AND lss.sample_number = ls.sample_number
    ), '[]'::jsonb) AS stations
  FROM public.locality_samples ls
`;
const SAMPLES_ORDER = `ORDER BY ls.locality_id, ls.sample_number`;
const ALL_SAMPLES_SQL = `${SAMPLES_SELECT} ${SAMPLES_ORDER}`;
const SAMPLES_OF_LOCALITIES_SQL = `${SAMPLES_SELECT} WHERE ls.locality_id = ANY($1::text[]) ${SAMPLES_ORDER}`;

const STATION_POINT_SQL = `
  SELECT ST_Y(point) AS lat, ST_X(point) AS lon
  FROM public.destination_stations WHERE station_group_id = $1
`;

const MAX_DISTANCE_OUTSIDE_M = 3000;

const OUTSIDE_COVERAGE_SQL = `
  SELECT NOT EXISTS (
    SELECT 1 FROM public.wards
    WHERE ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
  ) AND NOT EXISTS (
    SELECT 1 FROM public.destination_stations
    WHERE ST_DWithin(point::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
  ) AS outside
`;

interface SampleRow extends LocalitySample {
  localityId: string;
}

export async function loadSamples(
  pool: DbPool,
  localityIds?: readonly string[],
): Promise<Map<string, LocalitySample[]>> {
  const rows =
    localityIds === undefined
      ? await rowsOf<SampleRow>(pool, ALL_SAMPLES_SQL)
      : await rowsOf<SampleRow>(pool, SAMPLES_OF_LOCALITIES_SQL, [localityIds]);
  const byLocality = new Map<string, LocalitySample[]>();
  for (const row of rows) {
    const list = byLocality.get(row.localityId) ?? [];
    list.push({
      sampleNumber: row.sampleNumber,
      lat: row.lat,
      lon: row.lon,
      stations: row.stations,
    });
    byLocality.set(row.localityId, list);
  }
  return byLocality;
}

export const graphFor = (graphs: TransitGraphs, period: Anchor["period"]) =>
  period === "peak" ? graphs.peak : graphs.offpeak;

export function routedCommutes(
  dijkstra: ReturnType<typeof reverseDijkstra>,
  destination: Destination,
  samples: ReadonlyMap<string, LocalitySample[]>,
  localityIds: readonly string[],
) {
  return localityIds.map((id) =>
    localityCommute(samples.get(id) ?? [], destination, dijkstra, NO_LOOKUPS),
  );
}

type ResolvedAnchor = { ok: true; key: string; destination: Destination };
type Resolved = ResolvedAnchor | { ok: false; refused: RefusedAnchor };

async function isOutsideCoverage(
  pool: DbPool,
  point: { lat: number; lon: number },
): Promise<boolean> {
  const rows = await rowsOf<{ outside: boolean }>(pool, OUTSIDE_COVERAGE_SQL, [
    point.lon,
    point.lat,
    MAX_DISTANCE_OUTSIDE_M,
  ]);
  return rows[0]?.outside === true;
}

const refuse = (anchor: Anchor, reason: RefusedAnchor["reason"], message: string): Resolved => ({
  ok: false,
  refused: { anchorId: anchor.id, reason, message },
});

async function resolveStationAnchor(
  pool: DbPool,
  anchor: Anchor,
  stationId: string,
): Promise<Resolved> {
  const rows = await rowsOf<{ lat: number | null; lon: number | null }>(pool, STATION_POINT_SQL, [
    stationId,
  ]);
  const row = rows[0];
  if (row === undefined) {
    return refuse(
      anchor,
      "unknown_station",
      `Unknown station "${stationId}". Use a station id from lookup.`,
    );
  }
  const point = row.lat !== null && row.lon !== null ? { lat: row.lat, lon: row.lon } : null;
  return {
    ok: true,
    key: `station:${stationId}`,
    destination: { seeds: [{ node: stationId, walkMinutes: 0 }], point },
  };
}

async function resolvePointAnchor(
  pool: DbPool,
  anchor: Anchor,
  point: NonNullable<Anchor["point"]>,
): Promise<Resolved> {
  const seeds: DijkstraSeed[] = await findAccessStations(pool, point);
  if (seeds.length === 0) {
    return refuse(
      anchor,
      "no_station_within_1500m",
      `No station in the data is within ${String(MAX_DESTINATION_WALK_M)} m of (${String(point.lat)}, ${String(point.lon)}).`,
    );
  }
  return {
    ok: true,
    key: `point:${point.lat.toFixed(5)},${point.lon.toFixed(5)}`,
    destination: { seeds, point },
  };
}

async function resolveAnchor(pool: DbPool, anchor: Anchor): Promise<Resolved> {
  if (anchor.stationId !== undefined) return resolveStationAnchor(pool, anchor, anchor.stationId);
  if (anchor.point !== undefined) return resolvePointAnchor(pool, anchor, anchor.point);
  return refuse(anchor, "unknown_station", "Anchor has neither a stationId nor a point.");
}

export async function resolveAnchorTarget(
  pool: DbPool,
  anchor: Anchor,
): Promise<{ key: string; destination: Destination } | null> {
  const resolved = await resolveAnchor(pool, anchor);
  return resolved.ok ? { key: resolved.key, destination: resolved.destination } : null;
}

function outsideCoverage(anchor: Anchor, message: string): RefusedAnchor {
  return { anchorId: anchor.id, reason: "outside_coverage", message };
}

function memoizedSamples(pool: DbPool): () => Promise<Map<string, LocalitySample[]>> {
  let samplesPromise: Promise<Map<string, LocalitySample[]>> | null = null;
  return () => {
    samplesPromise ??= loadSamples(pool).catch((err: unknown) => {
      samplesPromise = null;
      throw err;
    });
    return samplesPromise;
  };
}

export function createComputeAnchorTimes(deps: AnchorTimesDeps): ComputeAnchorTimes {
  const getSamples = memoizedSamples(deps.pool);
  const cache = new WeakMap<readonly AreaFeatures[], Map<string, Float64Array>>();

  const minutesToAreas = async (
    anchor: Anchor,
    resolved: ResolvedAnchor,
    areas: readonly AreaFeatures[],
    areaCache: Map<string, Float64Array>,
  ): Promise<Float64Array> => {
    const cacheKey = `${anchor.period}|${resolved.key}`;
    const cached = areaCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const samples = await getSamples();
    const dijkstra = reverseDijkstra(
      graphFor(deps.graphs, anchor.period),
      resolved.destination.seeds,
    );
    const commutes = routedCommutes(
      dijkstra,
      resolved.destination,
      samples,
      areas.map((area) => area.locality_id),
    );
    const minutes = Float64Array.from(commutes, (commute) =>
      commute === null ? Number.NaN : commute.totalMinutes,
    );
    areaCache.set(cacheKey, minutes);
    return minutes;
  };

  const timesOrRefusal = async (
    anchor: Anchor,
    areas: readonly AreaFeatures[],
    areaCache: Map<string, Float64Array>,
  ): Promise<Float64Array | RefusedAnchor> => {
    const resolved = await resolveAnchor(deps.pool, anchor);
    if (!resolved.ok) return resolved.refused;
    const point = resolved.destination.point;
    if (point !== null && (await isOutsideCoverage(deps.pool, point))) {
      return outsideCoverage(
        anchor,
        `This anchor is more than ${String(MAX_DISTANCE_OUTSIDE_M / 1000)} km from the 23 wards and from every station the data covers, about 40 km around Tokyo Station.`,
      );
    }
    const minutes = await minutesToAreas(anchor, resolved, areas, areaCache);
    if (!minutes.some((m) => Number.isFinite(m))) {
      return outsideCoverage(
        anchor,
        "No area in the data can reach this anchor by rail or on foot.",
      );
    }
    return minutes;
  };

  return async (anchors, areas) => {
    const times: AnchorTimes = {};
    const refused: RefusedAnchor[] = [];
    if (anchors.length === 0) return { times, refused };

    const graphsEmpty = deps.graphs.peak.nodes.size === 0 && deps.graphs.offpeak.nodes.size === 0;
    if (graphsEmpty) {
      throw new ApiError(503, "GRAPH_UNAVAILABLE", "The transit graph has not been loaded yet.");
    }

    const areaCache = cache.get(areas) ?? new Map<string, Float64Array>();
    cache.set(areas, areaCache);

    for (const anchor of anchors) {
      const result = await timesOrRefusal(anchor, areas, areaCache);
      if (result instanceof Float64Array) times[anchor.id] = result;
      else refused.push(result);
    }
    return { times, refused };
  };
}
