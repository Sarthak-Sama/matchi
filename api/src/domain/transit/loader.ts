import type { DbPool } from "../../db.js";
import { buildGraphs } from "@tokyo/shared";
import type { RailEdgeRow, TransitGraphs } from "@tokyo/shared";

const LOAD_RAIL_EDGES_SQL = `
  SELECT
    re.from_station_group_id AS "fromStationGroupId",
    re.to_station_group_id AS "toStationGroupId",
    re.rail_line_id AS "railLineId",
    rl.name_en AS "railLineName",
    re.edge_type AS "edgeType",
    re.peak_travel_minutes AS "peakTravelMinutes",
    re.offpeak_travel_minutes AS "offpeakTravelMinutes",
    re.peak_wait_minutes AS "peakWaitMinutes",
    re.offpeak_wait_minutes AS "offpeakWaitMinutes",
    re.confidence AS "confidence"
  FROM public.rail_edges re
  LEFT JOIN public.rail_lines rl ON rl.rail_line_id = re.rail_line_id
`;

export async function loadRailEdges(pool: DbPool): Promise<RailEdgeRow[]> {
  const result = (await pool.query(LOAD_RAIL_EDGES_SQL)) as { rows: RailEdgeRow[] };
  return result.rows;
}

// Fitted by calibrate:transit; undefined leaves the default in shared/src/config/scoring.ts.
async function loadTransferPenalty(pool: DbPool): Promise<number | undefined> {
  const result = (await pool.query(
    `SELECT value FROM public.transit_params WHERE key = 'transfer_penalty_minutes'`,
  )) as { rows: { value?: number }[] };
  return result.rows[0]?.value;
}

export async function reloadGraph(pool: DbPool): Promise<TransitGraphs> {
  const edges = await loadRailEdges(pool);
  if (edges.length === 0) {
    console.warn(
      "reloadGraph: loaded zero rail_edges rows — the transit graph is empty. " +
        "/v1/optimize will report 503 GRAPH_UNAVAILABLE until transit data is imported.",
    );
  }
  return buildGraphs(edges, await loadTransferPenalty(pool));
}
