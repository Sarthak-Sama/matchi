import type { StationSuggestion } from "@tokyo/shared";
import { STATIONS_DEFAULT_LIMIT, STATIONS_MAX_LIMIT, stationsResponseSchema } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../application.js";
import { rowsOf } from "../db.js";
import { assertDevResponseShape } from "./lib/dev-response-check.js";
import {
  escapeLikeWildcards,
  similarityScoreSql,
  STATION_GROUP_MATCH_COLUMNS,
  textMatchSql,
} from "./lib/text-ranking.js";
import { railLineDisplayName, type RailLineRow } from "./lib/rail-line-names.js";
import { parseOrThrow } from "./lib/validation.js";

const STATIONS_QUERY_MAX_LENGTH = 100;

const stationsQuerySchema = z
  .object({
    query: z.string().min(1).max(STATIONS_QUERY_MAX_LENGTH),
    limit: z.coerce.number().int().min(1).default(STATIONS_DEFAULT_LIMIT),
  })
  .strict();

const STATIONS_SQL = `
  SELECT
    sg.station_group_id AS "stationGroupId",
    sg.name_en AS "nameEn",
    sg.name_ja AS "nameJa",
    sg.aliases,
    ST_Y(sg.point) AS lat,
    ST_X(sg.point) AS lon,
    COALESCE(lines.rows, '[]'::jsonb) AS lines,
    ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} AS score
  FROM public.destination_stations sg
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(DISTINCT jsonb_build_object(
      'railLineId', rl.rail_line_id, 'nameEn', rl.name_en, 'nameJa', rl.name_ja
    )) AS rows
    FROM (
      SELECT from_station_group_id, to_station_group_id, rail_line_id FROM public.rail_edges
      UNION ALL
      SELECT from_station_group_id, to_station_group_id, rail_line_id FROM public.wider_rail_edges
    ) re
    JOIN (
      SELECT rail_line_id, name_en, name_ja FROM public.rail_lines
      UNION ALL
      SELECT rail_line_id, name_en, name_ja FROM public.wider_lines
    ) rl ON rl.rail_line_id = re.rail_line_id
    WHERE re.from_station_group_id = sg.station_group_id OR re.to_station_group_id = sg.station_group_id
  ) lines ON true
  WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
  ORDER BY score DESC, sg.name_en ASC
  LIMIT $2
`;

interface StationRow {
  readonly stationGroupId: string;
  readonly nameEn: string;
  readonly nameJa: string;
  readonly aliases: string[];
  readonly lat: number;
  readonly lon: number;
  readonly lines: readonly RailLineRow[];
}

export function registerStationsRoute(app: FastifyInstance, deps: AppDeps): void {
  app.get("/v1/stations", async (request, reply) => {
    const { query, limit } = parseOrThrow(stationsQuerySchema, request.query);
    const effectiveLimit = Math.min(limit, STATIONS_MAX_LIMIT);

    const rows = await rowsOf<StationRow>(deps.pool, STATIONS_SQL, [
      escapeLikeWildcards(query),
      effectiveLimit,
    ]);

    const results: StationSuggestion[] = rows.map((row) => ({
      stationGroupId: row.stationGroupId,
      nameEn: row.nameEn,
      nameJa: row.nameJa,
      aliases: row.aliases,
      lines: [...new Set(row.lines.map(railLineDisplayName))].sort(),
      lat: row.lat,
      lon: row.lon,
    }));

    const body = { results };
    assertDevResponseShape(
      deps.config,
      request.log,
      stationsResponseSchema,
      body,
      "GET /v1/stations",
    );

    reply.status(200).send(body);
  });
}
