import type { Anchor, AreaProfile } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import type { ComputeRouteFacts, RouteFact } from "./route-facts.js";

const NEAR_STATION_WALK_MIN = 20;
const NEAR_STATION_LIMIT = 3;

export interface LineCrowding {
  operatorJa: string;
  lineJa: string;
  peakPercent: number;
  sectionJa: string;
  fiscalYear: number;
}

export interface LastTrain {
  stationJa: string;
  walkMinutes: number;
  latest: string;
  operatorJa: string;
  lineJa: string;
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

function profilePeakCrowding(top: LineCrowding): NonNullable<ProfileTransit["peakCrowding"]> {
  return {
    operatorJa: top.operatorJa,
    lineJa: top.lineJa,
    percent: top.peakPercent,
    fiscalYear: top.fiscalYear,
  };
}

function profileLastTrain(last: LastTrain): NonNullable<ProfileTransit["lastTrain"]> {
  return {
    stationJa: last.stationJa,
    walkMinutes: last.walkMinutes,
    latest: last.latest,
    operatorJa: last.operatorJa,
    lineJa: last.lineJa,
  };
}

export function profileTransitOf(facts: AreaTransitFacts | undefined): ProfileTransit | undefined {
  if (facts === undefined) return undefined;
  const transit: ProfileTransit = {};
  const top = facts.crowding[0];
  if (top !== undefined) transit.peakCrowding = profilePeakCrowding(top);
  if (facts.lastTrain !== null) transit.lastTrain = profileLastTrain(facts.lastTrain);
  return Object.keys(transit).length > 0 ? transit : undefined;
}

const crowdingLabel = (fiscalYear: number): string =>
  `MLIT ${String(fiscalYear)} weekday morning peak hour, load as percent of capacity on the busiest section of each line; 100 is full seats and straps, 150 is shoulder to shoulder, 180 is hard to move. A line's busiest section is usually near the centre, so the part of the line you ride may be quieter.`;

const LAST_TRAIN_LABEL =
  "latest weekday departure from the nearest station that has timetable data, any direction (away from the centre it is usually the last train home). Times after 24:00 are shown as 00:xx. Timetables come from ODPT for Tokyo Metro, Toei, Rinkai, Tsukuba Express and Yurikamome, and from the published timetables of JR East and some private railways; other lines are unknown, which does not mean there is no late train.";

function formatPeakCrowding(crowding: readonly LineCrowding[], top: LineCrowding) {
  return {
    busiest_line: {
      untrusted_text: {
        operator_ja: top.operatorJa,
        line_ja: top.lineJa,
        busiest_section_ja: top.sectionJa,
      },
    },
    peak_percent: top.peakPercent,
    lines_at_nearest_stations: crowding.slice(0, 4).map((line) => ({
      untrusted_text: { operator_ja: line.operatorJa, line_ja: line.lineJa },
      peak_percent: line.peakPercent,
    })),
    label: crowdingLabel(top.fiscalYear),
  };
}

function formatLastTrain(last: LastTrain) {
  return {
    station: { untrusted_text: { name_ja: last.stationJa } },
    walk_minutes: last.walkMinutes,
    latest_departure: last.latest,
    line: { untrusted_text: { operator_ja: last.operatorJa, line_ja: last.lineJa } },
    stations_with_data: last.stationsWithData,
    stations_checked: last.stationsChecked,
    label: LAST_TRAIN_LABEL,
  };
}

export function formatAreaTransitFacts(
  facts: AreaTransitFacts | undefined,
): Record<string, unknown> | null {
  if (facts === undefined) return null;
  const out: Record<string, unknown> = {};
  const top = facts.crowding[0];
  if (top !== undefined) out["peak_crowding"] = formatPeakCrowding(facts.crowding, top);
  if (facts.lastTrain !== null) out["last_train"] = formatLastTrain(facts.lastTrain);
  return out;
}

export interface ShortlistFacts {
  routes: Map<string, RouteFact[]>;
  areas: Map<string, AreaTransitFacts>;
}

export async function loadShortlistFacts(
  deps: { pool: DbPool; computeRouteFacts: ComputeRouteFacts },
  anchors: readonly Anchor[],
  localityIds: readonly string[],
): Promise<ShortlistFacts> {
  if (localityIds.length === 0) return { routes: new Map(), areas: new Map() };
  try {
    const routesPending =
      anchors.length > 0
        ? deps.computeRouteFacts(anchors, localityIds)
        : new Map<string, RouteFact[]>();
    const [routes, areas] = await Promise.all([
      routesPending,
      areaTransitFacts(deps.pool, localityIds),
    ]);
    return { routes, areas };
  } catch {
    return { routes: new Map(), areas: new Map() };
  }
}
