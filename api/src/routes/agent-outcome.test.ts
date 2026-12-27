import type { AreaFeatures, Engine, Profile } from "@tokyo/shared";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";

import type { FeatureStore } from "../agent/feature-store.js";
import { ApiError } from "../errors.js";
import { MemorySessionStore } from "../test-support/memory-session-store.js";
import { registerAgentOutcomeRoute, scrubEvidence, scrubProfile } from "./agent-outcome.js";

const profile = {
  anchors: [
    {
      id: "work",
      label: "My office in Shibuya",
      stationId: "s1",
      point: { lat: 35.1, lon: 139.1 },
      tripsPerWeek: 5,
      period: "peak",
    },
  ],
  enoughMultipliers: {},
} as unknown as Profile;
const features = {
  areas: [{ locality_id: "a" }, { locality_id: "b" }] as AreaFeatures[],
  params: { rentElasticity: 0.36, layoutAreaSqm: {} },
  columnComments: {},
  sources: {},
  aliases: [],
  release: "rel-1",
  schemaVersion: null,
  areaIndex: new Map([
    ["a", 0],
    ["b", 1],
  ]),
} as FeatureStore;

function build() {
  const engine = {
    snapshot: () => ({
      profile,
      evidence: [
        {
          id: "e1",
          type: "like_area",
          area: "a",
          strength: "normal",
          quote: "I hate crowds, call me on 090-0000",
        },
      ],
      seed: 7,
      questionsAsked: 0,
    }),
    recommend: () => ({ shortlist: [{ localityId: "a" }, { localityId: "b" }] }),
  } as unknown as Engine;
  const sessions = new MemorySessionStore(() => engine, features);
  const query = vi.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>(
    async () => ({ rows: [] }),
  );
  const app = Fastify();
  app.setErrorHandler((err: Error, _req, reply) => {
    const e = err instanceof ApiError ? err : null;
    void reply
      .status(e?.statusCode ?? 500)
      .send({ error: { code: e?.code ?? "INTERNAL_ERROR", message: err.message } });
  });
  registerAgentOutcomeRoute(app, {
    getRuntime: async () => ({
      features,
      sessions,
      computeAnchorTimes: vi.fn(),
      computeRouteFacts: vi.fn(),
    }),
    pool: { query },
  });
  return { app, sessions, query };
}

describe("session outcome", () => {
  it("scrubs free text and locations before anything is stored", () => {
    expect(scrubProfile(profile).anchors[0]).toEqual({
      id: "work",
      label: "",
      stationId: "s1",
      tripsPerWeek: 5,
      period: "peak",
    });
    expect(
      JSON.stringify(
        scrubEvidence([
          { id: "e1", type: "like_area", area: "a", strength: "normal", quote: "secret words" },
        ]),
      ),
    ).not.toContain("secret");
  });

  it("leaves out what the person said about homes in their own words", () => {
    const home = {
      types: [],
      stayMonths: 24,
      openWishes: ["room for my kiln"],
      places: [{ name: "by my aunt's", maxWalk: 15 }],
    };
    expect(scrubProfile({ ...profile, home }).home).toEqual({ types: [], stayMonths: 24 });
  });

  it("stores the structured outcome only with consent, and removes it when consent is withdrawn", async () => {
    const { app, sessions, query } = build();
    const id = (await sessions.create()).id;
    const stored = await app.inject({
      method: "PUT",
      url: `/v1/agent/session/${id}/outcome`,
      payload: { consent: true, finalPick: "a" },
    });
    expect(stored.json()).toEqual({ stored: true });
    const params = query.mock.calls[0]![1]!;
    expect(String(query.mock.calls[0]![0])).toContain("INSERT INTO public.session_outcomes");
    expect(params[4]).toBe("a");
    expect(JSON.stringify(params)).not.toContain("hate crowds");
    expect(JSON.stringify(params)).not.toContain("Shibuya office");

    const withdrawn = await app.inject({
      method: "PUT",
      url: `/v1/agent/session/${id}/outcome`,
      payload: { consent: false },
    });
    expect(withdrawn.json()).toEqual({ stored: false });
    expect(String(query.mock.calls[1]![0])).toContain("DELETE FROM public.session_outcomes");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("refuses an unknown session and an unknown final pick", async () => {
    const { app, sessions } = build();
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/v1/agent/session/nope/outcome",
          payload: { consent: true },
        })
      ).statusCode,
    ).toBe(404);
    const id = (await sessions.create()).id;
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/v1/agent/session/${id}/outcome`,
          payload: { consent: true, finalPick: "zzz" },
        })
      ).statusCode,
    ).toBe(400);
  });
});
