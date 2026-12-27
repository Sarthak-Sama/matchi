import type { Engine, HomeCard, HomeVector, LoggedEvidence } from "@tokyo/shared";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { registerErrorHandler } from "../error-handler.js";
import { registerAgentOutcomeRoute } from "./agent-outcome.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const DAY_MS = 24 * 3_600_000;

const vector = (house: string): HomeVector => ({
  v: 1,
  house,
  room: `r${house}`,
  savedYen: 1000 * Number(house),
  overBudgetYen: 0,
  onceYen: 0,
  oddYen: 0,
  hours: 10,
  overCapHours: 0,
  sat: new Array<number>(20).fill(0.5),
  look: { space: "s", z: [0.123456], words: [] },
});
const chose = (id: string, house: string, daysAgo: number): LoggedEvidence => ({
  id,
  type: "choose_home",
  chosen: vector(house),
  over: [vector("2"), vector("3")],
  strength: "normal",
  source: "tap",
  quote: "my secret words",
  at: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
});

describe.skipIf(!isLocal)("sharing an outcome, against the local database", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const made: string[] = [];
  let id: string;
  let evidence: LoggedEvidence[];

  const app = Fastify();
  registerErrorHandler(app);
  registerAgentOutcomeRoute(app, {
    pool,
    getRuntime: () =>
      Promise.resolve({
        features: { areaIndex: new Map(), release: null },
        homes: {
          open: () => Promise.resolve({ ranking: { vector } }),
          saved: (refs: { houseId: string; roomId: string | null }[]) =>
            Promise.resolve(
              refs.map((ref) => ({ ...ref, name: `Home ${ref.houseId}` }) as HomeCard),
            ),
        },
        sessions: {
          get: (asked: string) =>
            Promise.resolve(
              asked === id
                ? {
                    id,
                    anchorTimes: {},
                    engine: {
                      snapshot: () => ({
                        profile: { anchors: [], enoughMultipliers: {} },
                        evidence,
                        seed: 1,
                      }),
                      recommend: () => ({ shortlist: [] }),
                    } as unknown as Engine,
                  }
                : undefined,
            ),
        },
      } as unknown as AgentRuntime),
  });

  const say = async (...items: LoggedEvidence[]) => {
    evidence = items;
    await pool.query("UPDATE public.agent_sessions SET state = $2 WHERE id = $1", [
      id,
      JSON.stringify({ evidence }),
    ]);
  };
  const put = (payload: object) =>
    app.inject({ method: "PUT", url: `/v1/agent/session/${id}/outcome`, payload });
  const view = async () =>
    (await app.inject({ method: "GET", url: `/v1/agent/session/${id}/outcome` })).json();
  const row = async () =>
    (await pool.query("SELECT * FROM public.session_outcomes WHERE session_id = $1", [id])).rows[0];

  beforeEach(async () => {
    id = randomUUID();
    made.push(id);
    evidence = [];
    await pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version)
       VALUES ($1, '{}', '{}', '[]', 1)`,
      [id],
    );
  });
  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM public.session_outcomes WHERE session_id = ANY($1)", [made]);
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1)", [made]);
    await pool.end();
  });

  it("keeps each choice with every home then on screen, only while they agree", async () => {
    await say(chose("e1", "1", 0));
    await put({ consent: false, shown: ["1", "2"] });
    expect(await row()).toBeUndefined();

    const words: LoggedEvidence = {
      id: "e2",
      type: "style_word",
      word: "secret look",
      sign: 1,
      space: "s",
      strength: "normal",
    };
    await say(chose("e1", "1", 0), words);
    expect((await put({ consent: true, shown: ["1", "2", "3", "4"] })).statusCode).toBe(200);
    await say(chose("e1", "1", 0), words, chose("e3", "4", 0));
    await put({ consent: true, shown: ["5", "6"] });

    const kept = await row();
    // The first choice came before they agreed, so what it was made from is not known.
    expect(kept.home_actions).toEqual([
      { id: "e1", kind: "choose", house: "1", screen: null },
      { id: "e3", kind: "choose", house: "4", screen: 0 },
    ]);
    const [first, now] = kept.home_shown;
    expect(first.homes.map((home: HomeVector) => home.savedYen)).toEqual([1000, 2000, 3000, 4000]);
    expect(now.homes).toHaveLength(2);
    expect(JSON.stringify(kept)).not.toContain("secret");
    expect(JSON.stringify([kept.home_shown, kept.home_actions])).not.toContain("0.123456");

    await put({ consent: false });
    expect(await row()).toBeUndefined();
  });

  it("asks once, thirty days after a home was saved, whether they took one", async () => {
    await say(chose("e1", "1", 29));
    await put({ consent: true });
    expect(await view()).toEqual({ stored: true, tookOneOf: null });

    await say(chose("e1", "1", 31), chose("e2", "4", 2));
    expect((await view()).tookOneOf).toEqual([
      { id: "4", name: "Home 4" },
      { id: "1", name: "Home 1" },
    ]);
    expect((await put({ consent: true, took: "999" })).statusCode).toBe(400);
    await put({ consent: true, took: "1" });
    expect((await row()).final_pick).toBe("home:1");
    expect((await view()).tookOneOf).toBeNull();

    // Not after agreeing afresh either.
    await put({ consent: false });
    await put({ consent: true });
    expect(await view()).toEqual({ stored: true, tookOneOf: null });
  });

  it("stops asking for good when the question is dismissed", async () => {
    await say(chose("e1", "1", 31));
    expect((await view()).tookOneOf).toBeNull();
    await put({ consent: true });
    await put({ consent: true, took: null });
    expect((await row()).final_pick).toBeNull();
    expect((await view()).tookOneOf).toBeNull();
  });
});
