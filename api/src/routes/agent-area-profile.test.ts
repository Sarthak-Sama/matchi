import type { AreaFeatures } from "@tokyo/shared";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { ApiError } from "../application.js";
import type { DbPool } from "../db.js";
import type { AgentRuntime } from "../agent/runtime.js";
import { registerAgentAreaProfileRoute } from "./agent-area-profile.js";

const areas = [
  {
    locality_id: "a",
    daycare_count: 9,
    school_primary_count: 2,
    school_secondary_count: 0,
    library_count: 1,
    hospital_count: null,
    population_density_per_km2: 12345.6,
    persons_per_household: 1.834,
    share_age_0_14: 0.1234,
  },
] as unknown as AreaFeatures[];

const emptyPool = { query: async () => ({ rows: [] }) } as DbPool;

function build(pool: DbPool = emptyPool) {
  const app = Fastify();
  app.setErrorHandler((err: Error, _req, reply) => {
    if (err instanceof ApiError) {
      void reply.status(err.statusCode).send({ error: { code: err.code, message: err.message } });
      return;
    }
    void reply.status(500).send({ error: { code: "INTERNAL_ERROR", message: err.message } });
  });
  const features = { areas, areaIndex: new Map([["a", 0]]) } as unknown as AgentRuntime["features"];
  registerAgentAreaProfileRoute(app, {
    getRuntime: async () => ({ features }) as AgentRuntime,
    pool,
  });
  return app;
}

describe("GET /v1/agent/areas/:localityId/profile", () => {
  it("returns the counts and census figures, leaving out the missing ones", async () => {
    const res = await build().inject({ method: "GET", url: "/v1/agent/areas/a/profile" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      dailyLife: Record<string, number>;
      residents: Record<string, number>;
      catchment: { radiusM: number; walkMinutes: number };
    };
    expect(body.dailyLife).toEqual({
      daycare: 9,
      schoolPrimary: 2,
      schoolSecondary: 0,
      library: 1,
    });
    expect(body.residents).toEqual({
      densityPerKm2: 12346,
      personsPerHousehold: 1.8,
      shareUnder15: 0.123,
    });
    // 800 m circle x 1.3 street detour = 1,040 m of walking, at 80 m/min.
    expect(body.catchment).toEqual({ radiusM: 1040, walkMinutes: 13 });
  });

  it("answers 404 for an unknown area", async () => {
    const res = await build().inject({ method: "GET", url: "/v1/agent/areas/nope/profile" });
    expect(res.statusCode).toBe(404);
    expect((res.json() as { error: { code: string } }).error.code).toBe("AREA_NOT_FOUND");
  });

  it("adds the peak crowding of the nearest lines when the pool has it, and omits it when the lookup fails", async () => {
    const rowsFor = (sql: string) =>
      sql.includes("FROM near")
        ? [{ localityId: "a", stationGroupId: "s1", walkMinutes: 5, stationJa: "木場" }]
        : sql.includes("line_crowding")
          ? [
              {
                stationGroupId: "s1",
                operatorJa: "東京地下鉄",
                lineJa: "5号線東西線",
                peakPercent: 160,
                sectionJa: "木場→門前仲町",
                fiscalYear: 2025,
              },
            ]
          : [];
    const ok = await build({
      query: async (sql: string) => ({ rows: rowsFor(sql) }),
    } as DbPool).inject({ method: "GET", url: "/v1/agent/areas/a/profile" });
    expect(
      (ok.json() as { transit: { peakCrowding: { percent: number } } }).transit.peakCrowding
        .percent,
    ).toBe(160);
    const broken = await build({
      query: async () => Promise.reject(new Error("no table")),
    } as DbPool).inject({ method: "GET", url: "/v1/agent/areas/a/profile" });
    expect(broken.statusCode).toBe(200);
    expect(broken.json()).not.toHaveProperty("transit");
  });
});
