import type { PlaceSuggestion } from "@tokyo/shared";
import { PLACES_LIMIT, placesResponseSchema } from "@tokyo/shared";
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
import { parseOrThrow } from "./lib/validation.js";

const PLACES_QUERY_MAX_LENGTH = 100;

const placesQuerySchema = z
  .object({
    query: z.string().min(1).max(PLACES_QUERY_MAX_LENGTH),
  })
  .strict();

const POI_MATCH_COLUMNS = {
  text: ["p.name", "p.name_en"],
  arrays: ["p.aliases"],
} as const;

const PLACES_SQL = `
  SELECT kind, id, name, "nameJa", category, lat, lon
  FROM (
    SELECT
      'station' AS kind,
      sg.station_group_id AS id,
      sg.name_en AS name,
      sg.name_ja AS "nameJa",
      NULL::text AS category,
      ST_Y(sg.point) AS lat,
      ST_X(sg.point) AS lon,
      0 AS destination_priority,
      ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} AS score
    FROM public.destination_stations sg
    WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}

    UNION ALL

    SELECT
      'poi' AS kind,
      'poi:' || p.id AS id,
      COALESCE(p.name_en, p.name) AS name,
      CASE WHEN p.name_en IS NOT NULL THEN p.name END AS "nameJa",
      p.category AS category,
      ST_Y(p.point) AS lat,
      ST_X(p.point) AS lon,
      CASE WHEN p.category = 'landmark' THEN 0 ELSE 1 END AS destination_priority,
      ${similarityScoreSql(POI_MATCH_COLUMNS, "$1")} AS score
    FROM public.pois p
    WHERE COALESCE(p.name_en, p.name) IS NOT NULL
      AND ${textMatchSql(POI_MATCH_COLUMNS, "$1")}
  ) matches
  ORDER BY destination_priority ASC, score DESC, name ASC
  LIMIT $2
`;

export function registerPlacesRoute(app: FastifyInstance, deps: AppDeps): void {
  app.get("/v1/places", async (request, reply) => {
    const { query } = parseOrThrow(placesQuerySchema, request.query);

    const results = await rowsOf<PlaceSuggestion>(deps.pool, PLACES_SQL, [
      escapeLikeWildcards(query),
      PLACES_LIMIT,
    ]);

    const body = { results };
    assertDevResponseShape(deps.config, request.log, placesResponseSchema, body, "GET /v1/places");

    reply.status(200).send(body);
  });
}
