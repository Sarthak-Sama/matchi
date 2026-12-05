// GET /v1/agent/areas/:localityId/profile: daily-life counts and census figures for one area.
// Served from the in-memory feature store; no query per request.
import { areaProfileOf } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { ApiError } from "../application.js";
import type { AgentRuntime } from "../agent/session.js";
import { areaTransitFacts, profileTransitOf } from "../agent/transit-facts.js";
import type { DbPool } from "../db.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentAreaProfileDeps {
  getRuntime: () => Promise<AgentRuntime>;
  /** For the transit facts (peak crowding, last train); without it the profile has none. */
  pool?: DbPool;
}

const ParamsSchema = z.object({ localityId: z.string().min(1).max(100) });

export function registerAgentAreaProfileRoute(app: FastifyInstance, deps: AgentAreaProfileDeps): void {
  app.get("/v1/agent/areas/:localityId/profile", async (request) => {
    const { localityId } = parseOrThrow(ParamsSchema, request.params);
    const { features } = await deps.getRuntime();
    const index = features.areaIndex.get(localityId);
    const area = index === undefined ? undefined : features.areas[index];
    if (area === undefined) throw new ApiError(404, "AREA_NOT_FOUND", `Unknown area "${localityId}"`);
    const transit = deps.pool === undefined ? undefined : profileTransitOf((await areaTransitFacts(deps.pool, [localityId])).get(localityId));
    return transit === undefined ? areaProfileOf(area) : { ...areaProfileOf(area), transit };
  });
}
