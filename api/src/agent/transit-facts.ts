import type { Anchor, AreaProfile } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import type { TransitGraphs } from "../domain/transit/graph.js";
import { reverseDijkstra } from "../domain/transit/dijkstra.js";
import type { Destination, localityCommute } from "../routes/lib/candidates.js";
import { graphFor, loadSamples, resolveAnchorTarget, routedCommutes } from "./anchor-times.js";

/** Stations within this many minutes' walk of the area count as "nearest". */
const NEAR_STATION_WALK_MIN = 20;
const NEAR_STATION_LIMIT = 3;

export interface LineCrowding {
  operatorJa: string;
  lineJa: string;
  /** MLIT peak-hour load of the line's busiest section, percent of capacity. */
  peakPercent: number;
  sectionJa: string;
  fiscalYear: number;
}

export interface LastTrain {
  stationJa: string;
  walkMinutes: number;
  /** "HH:MM"; 00:00 to 03:59 are after midnight. */
  latest: string;
  operatorJa: string;
  lineJa: string;
  /** Nearest stations (within the walk limit) that have timetable data, out of those checked. */
  stationsWithData: number;
  stationsChecked: number;
}

export interface AreaTransitFacts {
  crowding: LineCrowding[];
  lastTrain: LastTrain | null;
}

const NEAR_SQL = `
  WITH near AS (
    SELECT locality_id, station_group_id, min(walk_minutes) AS walk
    FROM public.locality_sample_stations
    WHERE locality_id = ANY($1::text[])
    GROUP BY locality_id, station_group_id
  ), ranked AS (
    SELECT near.*, row_number() OVER (PARTITION BY locality_id ORDER BY walk, station_group_id) AS rn
    FROM near WHERE walk <= $2
  )
  SELECT r.locality_id AS "localityId", r.station_group_id AS "stationGroupId", r.walk AS "walkMinutes",
    sg.name_ja AS "stationJa"
  FROM ranked r JOIN public.station_groups sg ON sg.station_group_id = r.station_group_id
  WHERE r.rn <= $3
  ORDER BY r.locality_id, r.walk, r.station_group_id
`;

const LINE_CROWDING_SQL = `
  SELECT DISTINCT ON (m.station_group_id, rl.rail_line_id)
    m.station_group_id AS "stationGroupId", rl.operator AS "operatorJa", rl.name_ja AS "lineJa",
    lc.peak_rate_pct AS "peakPercent", lc.section_ja AS "sectionJa", lc.fiscal_year AS "fiscalYear"
  FROM public.station_line_members m
  JOIN public.rail_lines rl ON rl.rail_line_id = m.rail_line_id
  JOIN public.line_crowding lc ON lc.rail_line_id = rl.rail_line_id
  WHERE m.station_group_id = ANY($1::text[])
  ORDER BY m.station_group_id, rl.rail_line_id, lc.peak_rate_pct DESC
`;

const LAST_TRAIN_SQL = `
  SELECT DISTINCT ON (station_group_id)
    station_group_id AS "stationGroupId", last_departure AS latest, operator_ja AS "operatorJa", line_ja AS "lineJa"
  FROM public.station_last_train
  WHERE station_group_id = ANY($1::text[])
  ORDER BY station_group_id, last_departure_min DESC
`;

interface NearRow {
  localityId: string;
  stationGroupId: string;
  walkMinutes: number;
  stationJa: string;
}

interface LastTrainRow {
  stationGroupId: string;
  latest: string;
  operatorJa: string;
  lineJa: string;
}

type CrowdingRow = LineCrowding & { stationGroupId: string };

const queryNearStations = (pool: DbPool, localityIds: readonly string[]) =>
  rowsOf<NearRow>(pool, NEAR_SQL, [localityIds, NEAR_STATION_WALK_MIN, NEAR_STATION_LIMIT]);

async function crowdingByStation(
  pool: DbPool,
  stationIds: string[],
): Promise<Map<string, LineCrowding[]>> {
  const rows = await rowsOf<CrowdingRow>(pool, LINE_CROWDING_SQL, [stationIds]);
  const byStation = new Map<string, LineCrowding[]>();
  for (const { stationGroupId, ...line } of rows) {
    const lines = byStation.get(stationGroupId) ?? [];
    lines.push(line);
    byStation.set(stationGroupId, lines);
  }
  return byStation;
}

async function lastTrainByStation(
  pool: DbPool,
  stationIds: string[],
): Promise<Map<string, LastTrainRow>> {
  const rows = await rowsOf<LastTrainRow>(pool, LAST_TRAIN_SQL, [stationIds]);
  return new Map(rows.map((row) => [row.stationGroupId, row]));
}

function groupByLocality(rows: readonly NearRow[]): Map<string, NearRow[]> {
  const byLocality = new Map<string, NearRow[]>();
  for (const row of rows) {
    const stations = byLocality.get(row.localityId) ?? [];
    stations.push(row);
    byLocality.set(row.localityId, stations);
  }
  return byLocality;
}

/** The latest train of the nearest station that has timetable data. */
function lastTrainOf(
  stations: readonly NearRow[],
  lastByStation: ReadonlyMap<string, LastTrainRow>,
): LastTrain | null {
  const withData = stations.filter((station) => lastByStation.has(station.stationGroupId));
  const nearest = withData[0];
  const last = nearest === undefined ? undefined : lastByStation.get(nearest.stationGroupId);
  if (nearest === undefined || last === undefined) return null;
  return {
    stationJa: nearest.stationJa,
    walkMinutes: nearest.walkMinutes,
    latest: last.latest,
    operatorJa: last.operatorJa,
    lineJa: last.lineJa,
    stationsWithData: withData.length,
    stationsChecked: stations.length,
  };
}

function crowdingOf(
  stations: readonly NearRow[],
  byStation: ReadonlyMap<string, LineCrowding[]>,
): LineCrowding[] {
  const lines = new Map<string, LineCrowding>();
  for (const station of stations) {
    for (const line of byStation.get(station.stationGroupId) ?? []) {
      lines.set(`${line.operatorJa}|${line.lineJa}`, line);
    }
  }
  return [...lines.values()].sort((a, b) => b.peakPercent - a.peakPercent);
}

/**
 * The facts of each locality in `localityIds`; a locality with nothing to report is absent from the map.
 * The facts are extras, so a failed query leaves them all out instead of failing the caller.
 */
export async function areaTransitFacts(
  pool: DbPool,
  localityIds: readonly string[],
): Promise<Map<string, AreaTransitFacts>> {
  const out = new Map<string, AreaTransitFacts>();
  if (localityIds.length === 0) return out;
  try {
    const near = await queryNearStations(pool, localityIds);
    const stationIds = [...new Set(near.map((row) => row.stationGroupId))];
    if (stationIds.length === 0) return out;
    const [crowding, lastByStation] = await Promise.all([
      crowdingByStation(pool, stationIds),
      lastTrainByStation(pool, stationIds),
    ]);
    for (const [localityId, stations] of groupByLocality(near)) {
      const facts = {
        crowding: crowdingOf(stations, crowding),
        lastTrain: lastTrainOf(stations, lastByStation),
      };
      if (facts.crowding.length > 0 || facts.lastTrain !== null) out.set(localityId, facts);
    }
  } catch {
    return new Map();
  }
  return out;
}

type ProfileTransit = NonNullable<AreaProfile["transit"]>;

export function profileTransitOf(facts: AreaTransitFacts | undefined): ProfileTransit | undefined {
  if (facts === undefined) return undefined;
  const transit: ProfileTransit = {};
  const top = facts.crowding[0];
  if (top !== undefined) {
    transit.peakCrowding = {
      operatorJa: top.operatorJa,
      lineJa: top.lineJa,
      percent: top.peakPercent,
      fiscalYear: top.fiscalYear,
    };
  }
  const last = facts.lastTrain;
  if (last !== null) {
    transit.lastTrain = {
      stationJa: last.stationJa,
      walkMinutes: last.walkMinutes,
      latest: last.latest,
      operatorJa: last.operatorJa,
      lineJa: last.lineJa,
    };
  }
  return Object.keys(transit).length > 0 ? transit : undefined;
}

const crowdingLabel = (fiscalYear: number): string =>
  `MLIT ${String(fiscalYear)} weekday morning peak hour, load as percent of capacity on the busiest section of each line; 100 is full seats and straps, 150 is shoulder to shoulder, 180 is hard to move. A line's busiest section is usually near the centre, so the part of the line you ride may be quieter.`;

const LAST_TRAIN_LABEL =
  "latest weekday departure from the nearest station that has timetable data, any direction (away from the centre it is usually the last train home). Times after 24:00 are shown as 00:xx. Only Toei and JR East timetables are covered; other lines are unknown, which does not mean there is no late train.";

/** The JSON a tool returns for the facts of an area. */
export function formatAreaTransitFacts(
  facts: AreaTransitFacts | undefined,
): Record<string, unknown> | null {
  if (facts === undefined) return null;
  const out: Record<string, unknown> = {};
  const top = facts.crowding[0];
  if (top !== undefined) {
    out["peak_crowding"] = {
      busiest_line: {
        untrusted_text: {
          operator_ja: top.operatorJa,
          line_ja: top.lineJa,
          busiest_section_ja: top.sectionJa,
        },
      },
      peak_percent: top.peakPercent,
      lines_at_nearest_stations: facts.crowding.slice(0, 4).map((line) => ({
        untrusted_text: { operator_ja: line.operatorJa, line_ja: line.lineJa },
        peak_percent: line.peakPercent,
      })),
      label: crowdingLabel(top.fiscalYear),
    };
  }
  const last = facts.lastTrain;
  if (last !== null) {
    out["last_train"] = {
      station: { untrusted_text: { name_ja: last.stationJa } },
      walk_minutes: last.walkMinutes,
      latest_departure: last.latest,
      line: { untrusted_text: { operator_ja: last.operatorJa, line_ja: last.lineJa } },
      stations_with_data: last.stationsWithData,
      stations_checked: last.stationsChecked,
      label: LAST_TRAIN_LABEL,
    };
  }
  return out;
}

export interface RouteLine {
  operatorJa: string;
  lineJa: string;
  peakPercent: number | null;
}

export interface RouteFact {
  anchorId: string;
  mode: "transit" | "walk";
  transfers: number;
  /** Rail lines on the median routed commute, in riding order. */
  lines: RouteLine[];
}

export type ComputeRouteFacts = (
  anchors: readonly Anchor[],
  localityIds: readonly string[],
) => Promise<Map<string, RouteFact[]>>;

export interface RouteFactsDeps {
  pool: DbPool;
  graphs: TransitGraphs;
}

const LINES_SQL = `
  SELECT rl.rail_line_id AS id, rl.operator AS "operatorJa", rl.name_ja AS "lineJa", max(lc.peak_rate_pct) AS "peakPercent"
  FROM public.rail_lines rl LEFT JOIN public.line_crowding lc ON lc.rail_line_id = rl.rail_line_id
  GROUP BY rl.rail_line_id, rl.operator, rl.name_ja
`;

async function loadLines(pool: DbPool): Promise<Map<string, RouteLine>> {
  const rows = await rowsOf<RouteLine & { id: string }>(pool, LINES_SQL);
  return new Map(rows.map(({ id, ...line }) => [id, line]));
}

type RoutedCommute = NonNullable<ReturnType<typeof localityCommute>>;

function routeFactOf(
  anchorId: string,
  commute: RoutedCommute,
  lineInfo: ReadonlyMap<string, RouteLine>,
): RouteFact {
  if (commute.mode === "walk") return { anchorId, mode: "walk", transfers: 0, lines: [] };
  const lineIds = new Set(
    (commute.path ?? []).flatMap((hop) => (hop.lineName === null ? [] : [hop.lineName])),
  );
  const lines = [...lineIds]
    .map((lineId) => lineInfo.get(lineId))
    .filter((line): line is RouteLine => line !== undefined);
  return { anchorId, mode: "transit", transfers: commute.transferCount, lines };
}

/**
 * Per locality and anchor, the transfers and lines of the commute the anchor-times
 * computation routes (the median over the area's sample points of the best route).
 * Anchors that cannot be resolved, and areas without a route, are left out. The
 * minutes are not touched: transfers already cost TRANSFER_PENALTY_MINUTES plus a
 * boarding wait in the routing, so this only reports them.
 */
export function createComputeRouteFacts(deps: RouteFactsDeps): ComputeRouteFacts {
  let linesPromise: Promise<Map<string, RouteLine>> | null = null;
  const getLines = (): Promise<Map<string, RouteLine>> => {
    linesPromise ??= loadLines(deps.pool).catch(() => {
      linesPromise = null;
      return new Map<string, RouteLine>();
    });
    return linesPromise;
  };

  const dijkstraCache = new Map<string, ReturnType<typeof reverseDijkstra>>();
  const dijkstraFor = (anchor: Anchor, target: { key: string; destination: Destination }) => {
    const key = `${anchor.period}|${target.key}`;
    let dijkstra = dijkstraCache.get(key);
    if (dijkstra === undefined) {
      dijkstra = reverseDijkstra(graphFor(deps.graphs, anchor.period), target.destination.seeds);
      dijkstraCache.set(key, dijkstra);
    }
    return dijkstra;
  };

  return async (anchors, localityIds) => {
    const out = new Map<string, RouteFact[]>();
    if (anchors.length === 0 || localityIds.length === 0) return out;
    const samples = await loadSamples(deps.pool, localityIds);
    const lineInfo = await getLines();
    for (const anchor of anchors) {
      const target = await resolveAnchorTarget(deps.pool, anchor);
      if (target === null) continue;
      const commutes = routedCommutes(
        dijkstraFor(anchor, target),
        target.destination,
        samples,
        localityIds,
      );
      for (const [i, commute] of commutes.entries()) {
        if (commute === null) continue;
        const id = localityIds[i]!;
        const facts = out.get(id) ?? [];
        facts.push(routeFactOf(anchor.id, commute, lineInfo));
        out.set(id, facts);
      }
    }
    return out;
  };
}

export interface ShortlistFacts {
  routes: Map<string, RouteFact[]>;
  areas: Map<string, AreaTransitFacts>;
}

/** The route and area facts of the shortlist. A failure leaves them out: the recommendation is complete without them. */
export async function loadShortlistFacts(
  deps: { pool: DbPool; computeRouteFacts: ComputeRouteFacts },
  anchors: readonly Anchor[],
  localityIds: readonly string[],
): Promise<ShortlistFacts> {
  if (localityIds.length === 0) return { routes: new Map(), areas: new Map() };
  try {
    const [routes, areas] = await Promise.all([
      anchors.length > 0
        ? deps.computeRouteFacts(anchors, localityIds)
        : new Map<string, RouteFact[]>(),
      areaTransitFacts(deps.pool, localityIds),
    ]);
    return { routes, areas };
  } catch {
    return { routes: new Map(), areas: new Map() };
  }
}

const ROUTE_LABEL =
  "MLIT peak-hour load of the busiest section of the most crowded line on this route, percent of capacity; your part may be quieter";

export function formatRouteFact(fact: RouteFact): Record<string, unknown> {
  const formatted = {
    anchor_id: fact.anchorId,
    mode: fact.mode,
    transfers: fact.transfers,
    transfers_label: "train changes on this commute; already counted in the minutes",
    lines: fact.lines.map((line) => ({
      untrusted_text: { operator_ja: line.operatorJa, line_ja: line.lineJa },
    })),
  };
  const crowded = fact.lines
    .filter((line) => line.peakPercent !== null)
    .sort((a, b) => (b.peakPercent ?? 0) - (a.peakPercent ?? 0))[0];
  if (crowded === undefined) return formatted;
  return {
    ...formatted,
    busiest_line_peak_percent: crowded.peakPercent,
    busiest_line: { untrusted_text: { operator_ja: crowded.operatorJa, line_ja: crowded.lineJa } },
    busiest_line_label: ROUTE_LABEL,
  };
}
