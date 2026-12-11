import { areaProfileOf } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { areaTransitFacts, profileTransitOf } from "../agent/transit-facts.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentAreaProfileDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

const ParamsSchema = z.object({ localityId: z.string().min(1).max(100) });

export function registerAgentAreaProfileRoute(
  app: FastifyInstance,
  deps: AgentAreaProfileDeps,
): void {
  app.get("/v1/agent/areas/:localityId/profile", async (request) => {
    const { localityId } = parseOrThrow(ParamsSchema, request.params);
    const { features } = await deps.getRuntime();
    const index = features.areaIndex.get(localityId);
    const area = index === undefined ? undefined : features.areas[index];
    if (area === undefined)
      throw new ApiError(404, "AREA_NOT_FOUND", `Unknown area "${localityId}"`);
    const facts = await areaTransitFacts(deps.pool, [localityId]);
    const transit = profileTransitOf(facts.get(localityId));
    return { ...areaProfileOf(area), ...(transit && { transit }) };
  });
}
