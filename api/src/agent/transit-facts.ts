// Commute facts that sit beside the commute minutes and do not change them (R9, D12):
//   - per area: the MLIT peak crowding of the lines at the nearest stations, and the
//     latest weekday departure at the nearest station with timetable data;
//   - per area and anchor: the transfers on the routed commute, the lines it uses and
//     the peak crowding of the busiest of them.
// Everything is null-safe: a missing table, a station with no timetable row or a line
// with no MLIT row leaves the fact out. Unknown is never reported as "none".
import type { Anchor } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { reverseDijkstra } from "../domain/transit/dijkstra.js";
import type { TransitGraphs } from "../domain/transit/graph.js";
import type { LocalitySample } from "../routes/lib/candidates.js";
import { localityCommute } from "../routes/lib/candidates.js";
import type { NameLookups } from "../routes/lib/station-names.js";
import { resolveAnchorTarget } from "./anchor-times.js";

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

/**
 * The facts of each locality in `localityIds`; a locality with nothing to report is absent from the map.
 * Returns an empty map when the tables are missing or empty, or the query fails.
 */
export async function areaTransitFacts(
  pool: DbPool,
  localityIds: readonly string[],
): Promise<Map<string, AreaTransitFacts>> {
  const out = new Map<string, AreaTransitFacts>();
  if (localityIds.length === 0) return out;
  try {
    const near = (
      (await pool.query(NEAR_SQL, [localityIds, NEAR_STATION_WALK_MIN, NEAR_STATION_LIMIT])) as {
        rows: NearRow[];
      }
    ).rows;
    const stationIds = [...new Set(near.map((r) => r.stationGroupId))];
    if (stationIds.length === 0) return out;
    const crowdingRows = (
      (await pool.query(LINE_CROWDING_SQL, [stationIds])) as {
        rows: (LineCrowding & { stationGroupId: string })[];
      }
    ).rows;
    const lastRows = (
      (await pool.query(LAST_TRAIN_SQL, [stationIds])) as {
        rows: { stationGroupId: string; latest: string; operatorJa: string; lineJa: string }[];
      }
    ).rows;
    const lastByStation = new Map(lastRows.map((r) => [r.stationGroupId, r]));
    const crowdingByStation = new Map<string, LineCrowding[]>();
    for (const r of crowdingRows) {
      const list = crowdingByStation.get(r.stationGroupId) ?? [];
      list.push({
        operatorJa: r.operatorJa,
        lineJa: r.lineJa,
        peakPercent: r.peakPercent,
        sectionJa: r.sectionJa,
        fiscalYear: r.fiscalYear,
      });
      crowdingByStation.set(r.stationGroupId, list);
    }
    const byLocality = new Map<string, NearRow[]>();
    for (const r of near)
      byLocality.set(r.localityId, [...(byLocality.get(r.localityId) ?? []), r]);
    for (const [localityId, stations] of byLocality) {
      const lines = new Map<string, LineCrowding>();
      for (const s of stations)
        for (const c of crowdingByStation.get(s.stationGroupId) ?? [])
          lines.set(`${c.operatorJa}|${c.lineJa}`, c);
      const crowding = [...lines.values()].sort((a, b) => b.peakPercent - a.peakPercent);
      const withData = stations.filter((s) => lastByStation.has(s.stationGroupId));
      const first = withData[0];
      const last = first === undefined ? undefined : lastByStation.get(first.stationGroupId);
      const lastTrain: LastTrain | null =
        first === undefined || last === undefined
          ? null
          : {
              stationJa: first.stationJa,
              walkMinutes: first.walkMinutes,
              latest: last.latest,
              operatorJa: last.operatorJa,
              lineJa: last.lineJa,
              stationsWithData: withData.length,
              stationsChecked: stations.length,
            };
      if (crowding.length > 0 || lastTrain !== null) out.set(localityId, { crowding, lastTrain });
    }
  } catch {
    return new Map();
  }
  return out;
}

/** The `transit` field of the area profile (shared AreaProfile), or undefined when nothing is known. */
export interface ProfileTransit {
  peakCrowding?: { operatorJa: string; lineJa: string; percent: number; fiscalYear: number };
  lastTrain?: { stationJa: string; walkMinutes: number; latest: string; operatorJa: string; lineJa: string };
}

export function profileTransitOf(facts: AreaTransitFacts | undefined): ProfileTransit | undefined {
  if (facts === undefined) return undefined;
  const top = facts.crowding[0];
  const last = facts.lastTrain;
  if (top === undefined && last === null) return undefined;
  return {
    ...(top === undefined ? {} : { peakCrowding: { operatorJa: top.operatorJa, lineJa: top.lineJa, percent: top.peakPercent, fiscalYear: top.fiscalYear } }),
    ...(last === null
      ? {}
      : { lastTrain: { stationJa: last.stationJa, walkMinutes: last.walkMinutes, latest: last.latest, operatorJa: last.operatorJa, lineJa: last.lineJa } }),
  };
}

/** The JSON a tool returns for the facts of an area. */
export function formatAreaTransitFacts(
  facts: AreaTransitFacts | undefined,
): Record<string, unknown> | null {
  if (facts === undefined) return null;
  const top = facts.crowding[0];
  return {
    ...(top === undefined
      ? {}
      : {
          peak_crowding: {
            busiest_line: {
              untrusted_text: {
                operator_ja: top.operatorJa,
                line_ja: top.lineJa,
                busiest_section_ja: top.sectionJa,
              },
            },
            peak_percent: top.peakPercent,
            lines_at_nearest_stations: facts.crowding.slice(0, 4).map((c) => ({
              untrusted_text: { operator_ja: c.operatorJa, line_ja: c.lineJa },
              peak_percent: c.peakPercent,
            })),
            label: `MLIT ${String(top.fiscalYear)} weekday morning peak hour, load as percent of capacity on the busiest section of each line; 100 is full seats and straps, 150 is shoulder to shoulder, 180 is hard to move. A line's busiest section is usually near the centre, so the part of the line you ride may be quieter.`,
          },
        }),
    ...(facts.lastTrain === null
      ? {}
      : {
          last_train: {
            station: { untrusted_text: { name_ja: facts.lastTrain.stationJa } },
            walk_minutes: facts.lastTrain.walkMinutes,
            latest_departure: facts.lastTrain.latest,
            line: {
              untrusted_text: {
                operator_ja: facts.lastTrain.operatorJa,
                line_ja: facts.lastTrain.lineJa,
              },
            },
            stations_with_data: facts.lastTrain.stationsWithData,
            stations_checked: facts.lastTrain.stationsChecked,
            label:
              "latest weekday departure from the nearest station that has timetable data, any direction (away from the centre it is usually the last train home). Times after 24:00 are shown as 00:xx. Only Toei and JR East timetables are covered; other lines are unknown, which does not mean there is no late train.",
          },
        }),
  };
}

// ---------- Route facts: transfers and crowding along the routed commute ----------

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

const NO_LOOKUPS: NameLookups = { stationNames: new Map(), lineNames: new Map() };

const SAMPLES_SQL = `
  SELECT ls.locality_id AS "localityId", ls.sample_number AS "sampleNumber",
    ST_Y(ls.point) AS lat, ST_X(ls.point) AS lon,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object('stationGroupId', lss.station_group_id, 'walkMinutes', lss.walk_minutes, 'rank', lss.station_rank)
        ORDER BY lss.station_rank)
      FROM public.locality_sample_stations lss
      WHERE lss.locality_id = ls.locality_id AND lss.sample_number = ls.sample_number
    ), '[]'::jsonb) AS stations
  FROM public.locality_samples ls
  WHERE ls.locality_id = ANY($1::text[])
  ORDER BY ls.locality_id, ls.sample_number
`;

const LINES_SQL = `
  SELECT rl.rail_line_id AS id, rl.operator AS "operatorJa", rl.name_ja AS "lineJa", max(lc.peak_rate_pct) AS "peakPercent"
  FROM public.rail_lines rl LEFT JOIN public.line_crowding lc ON lc.rail_line_id = rl.rail_line_id
  GROUP BY rl.rail_line_id, rl.operator, rl.name_ja
`;

/**
 * Per locality and anchor, the transfers and lines of the commute the anchor-times
 * computation routes (the median over the area's sample points of the best route).
 * Anchors that cannot be resolved, and areas without a route, are left out. The
 * minutes are not touched: transfers already cost TRANSFER_PENALTY_MINUTES plus a
 * boarding wait in the routing, so this only reports them.
 */
export function createComputeRouteFacts(deps: RouteFactsDeps): ComputeRouteFacts {
  let lines: Promise<Map<string, RouteLine>> | null = null;
  const getLines = (): Promise<Map<string, RouteLine>> => {
    lines ??= (async () => {
      const rows = (
        (await deps.pool.query(LINES_SQL)) as {
          rows: { id: string; operatorJa: string; lineJa: string; peakPercent: number | null }[];
        }
      ).rows;
      return new Map(
        rows.map((r) => [
          r.id,
          { operatorJa: r.operatorJa, lineJa: r.lineJa, peakPercent: r.peakPercent },
        ]),
      );
    })().catch(() => {
      lines = null;
      return new Map<string, RouteLine>();
    });
    return lines;
  };
  const dijkstraCache = new Map<string, ReturnType<typeof reverseDijkstra>>();

  return async (anchors, localityIds) => {
    const out = new Map<string, RouteFact[]>();
    if (anchors.length === 0 || localityIds.length === 0) return out;
    const sampleRows = (
      (await deps.pool.query(SAMPLES_SQL, [localityIds])) as {
        rows: (LocalitySample & { localityId: string })[];
      }
    ).rows;
    const samples = new Map<string, LocalitySample[]>();
    for (const r of sampleRows) {
      samples.set(r.localityId, [
        ...(samples.get(r.localityId) ?? []),
        { sampleNumber: r.sampleNumber, lat: r.lat, lon: r.lon, stations: r.stations },
      ]);
    }
    const lineInfo = await getLines();
    for (const anchor of anchors) {
      const target = await resolveAnchorTarget(deps.pool, anchor);
      if (target === null) continue;
      const key = `${anchor.period}|${target.key}`;
      let dijkstra = dijkstraCache.get(key);
      if (dijkstra === undefined) {
        const graph = anchor.period === "peak" ? deps.graphs.peak : deps.graphs.offpeak;
        dijkstra = reverseDijkstra(graph, target.destination.seeds);
        dijkstraCache.set(key, dijkstra);
      }
      for (const id of localityIds) {
        const commute = localityCommute(
          samples.get(id) ?? [],
          target.destination,
          dijkstra,
          NO_LOOKUPS,
        );
        if (commute === null) continue;
        const ids = [
          ...new Set(
            (commute.path ?? []).flatMap((hop) => (hop.lineName === null ? [] : [hop.lineName])),
          ),
        ];
        const routeLines = ids.flatMap((lineId) => {
          const info = lineInfo.get(lineId);
          return info === undefined ? [] : [info];
        });
        const list = out.get(id) ?? [];
        list.push({
          anchorId: anchor.id,
          mode: commute.mode === "walk" ? "walk" : "transit",
          transfers: commute.mode === "walk" ? 0 : commute.transferCount,
          lines: commute.mode === "walk" ? [] : routeLines,
        });
        out.set(id, list);
      }
    }
    return out;
  };
}

export function formatRouteFact(fact: RouteFact): Record<string, unknown> {
  const crowded = fact.lines
    .filter((l) => l.peakPercent !== null)
    .sort((a, b) => (b.peakPercent ?? 0) - (a.peakPercent ?? 0))[0];
  return {
    anchor_id: fact.anchorId,
    mode: fact.mode,
    transfers: fact.transfers,
    transfers_label: "train changes on this commute; already counted in the minutes",
    lines: fact.lines.map((l) => ({
      untrusted_text: { operator_ja: l.operatorJa, line_ja: l.lineJa },
    })),
    ...(crowded === undefined
      ? {}
      : {
          busiest_line_peak_percent: crowded.peakPercent,
          busiest_line: {
            untrusted_text: { operator_ja: crowded.operatorJa, line_ja: crowded.lineJa },
          },
          busiest_line_label:
            "MLIT peak-hour load of the busiest section of the most crowded line on this route, percent of capacity; your part may be quieter",
        }),
  };
}
