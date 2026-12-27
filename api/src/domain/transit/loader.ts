import type { DbPool } from "../../db.js";
import { rowsOf } from "../../db.js";
import { buildGraphs } from "@tokyo/shared";
import type { RailEdgeRow, TransitGraphs } from "@tokyo/shared";

const edgesSql = (table: string, lines: string): string => `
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
  FROM ${table} re
  LEFT JOIN ${lines} rl ON rl.rail_line_id = re.rail_line_id
`;

// A line that starts inside the wards keeps its name there, whichever side of the edge a train is on.
const WIDER_LINES = `(
    SELECT rail_line_id, name_en FROM public.rail_lines
    UNION ALL
    SELECT rail_line_id, name_en FROM public.wider_lines
  )`;

const LOAD_RAIL_EDGES_SQL = `
  ${edgesSql("public.rail_edges", "public.rail_lines")}
  UNION ALL
  ${edgesSql("public.wider_rail_edges", WIDER_LINES)}
`;

export async function loadRailEdges(pool: DbPool): Promise<RailEdgeRow[]> {
  return rowsOf<RailEdgeRow>(pool, LOAD_RAIL_EDGES_SQL);
}

async function loadTransferPenalty(pool: DbPool): Promise<number | undefined> {
  const rows = await rowsOf<{ value?: number }>(
    pool,
    `SELECT value FROM public.transit_params WHERE key = 'transfer_penalty_minutes'`,
  );
  return rows[0]?.value;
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
