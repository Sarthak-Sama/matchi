import { createHmac, randomBytes, randomUUID } from "node:crypto";

import type { AgentStateView, AgentStreamEvent } from "@tokyo/shared";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../application.js";
import { emptyGraphs, testConfig } from "../test-support/fixtures.js";
import type { ModelRequest } from "./model-client.js";
import { deleteAccount } from "./session-store-pg.js";
import { HOME_TOOLS } from "./tool-homes.js";
import { reserveUse } from "./usage.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const pool = new Pool({ connectionString: url, max: 12 });
afterAll(() => pool.end());

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("./model-client.js", async (original) => ({
  ...(await original<object>()),
  createModelClientFromEnv: () => ({ complete }),
}));
vi.mock("./feature-store.js", async (original) => ({
  ...(await original<object>()),
  loadLatestRelease: () => Promise.resolve(null),
  loadFeatureStore: () =>
    Promise.resolve({
      areas: ["a", "b"].map((id, i) => ({
        locality_id: id,
        name_en: id,
        name_ja: id,
        ward_code: "99901",
        ward_name_en: "Test ward",
        ward_name_ja: "試験区",
        lat: 35.6,
        lon: 139.6 + i / 100,
        rent_per_sqm_yen: 2500,
        management_fee_yen: 4000,
        green_space_share: i / 10,
        land_price_used_fallback: false,
        access_confidence: "low",
      })),
      areaIndex: new Map([
        ["a", 0],
        ["b", 1],
      ]),
      params: { rentElasticity: 0.36, layoutAreaSqm: { "1K": 24 } },
      columnComments: {},
      sources: {},
      aliases: [],
      release: null,
      schemaVersion: null,
    }),
}));

const WEB = "http://localhost:3000";
const SECRET = randomUUID() + randomUUID();
const TURNS_A_DAY = 3;
const USAGE = { promptTokens: 20_000, completionTokens: 500 };
const REPLY = { text: "Noted.", toolCalls: [], ms: 1, finishReason: "stop", usage: USAGE };
// 20,000 tokens in at ¥50 a million and 500 out at ¥200.
const TURN_YEN = 1.1;
const HOME_TOOL_NAMES = HOME_TOOLS.map((tool) => tool.name);

// For routes that read what was sent before they ask whose plan it is.
const WELL_FORMED: Record<string, [query: string, body: object]> = {
  "/updates": ["?cursor=2026-12-01T00:00:00Z&since=2026-12-01T00:00:00Z&total=0", {}],
  "/:houseId/report": ["", { what: "there", roomId: "1" }],
};

interface Person {
  id: string;
  email: string;
  headers: Record<string, string>;
}

const build = (
  BILLING_ENABLED = true,
  HOMES_BY_GRANT = false,
): { app: FastifyInstance; routes: string[] } => {
  const app = buildApp({
    config: testConfig({
      ACCOUNTS_ENABLED: true,
      BILLING_ENABLED,
      HOMES_BY_GRANT,
      ACCOUNT_TURNS_PER_DAY: TURNS_A_DAY,
      AGENT_YEN_PER_MTOK_INPUT: 50,
      AGENT_YEN_PER_MTOK_OUTPUT: 200,
      CORS_ORIGIN: WEB,
      API_BASE_URL: "http://localhost:4000",
      AUTH_SECRET: SECRET,
      HOMES_ENABLED: true,
      RATE_LIMIT_MAX: 10_000,
      AGENT_DAILY_TURNS_PER_IP: 100_000,
      AGENT_DAILY_SESSIONS_PER_IP: 100_000,
    }),
    pool,
    graphs: emptyGraphs(),
  });
  const routes: string[] = [];
  app.addHook("onRoute", ({ method, url: path }) => {
    for (const one of [method].flat()) {
      if (one !== "HEAD" && one !== "OPTIONS") routes.push(`${one} ${path}`);
    }
  });
  return { app, routes };
};

describe.skipIf(!isLocal)("what a plan gives", () => {
  // Two servers, as two instances of the API would be.
  const [one, two, unbilled, trial] = [build(), build(), build(false), build(false, true)];
  const apps = [one.app, two.app, unbilled.app, trial.app];
  const people: string[] = [];

  const signIn = async (): Promise<Person> => {
    const email = `${randomUUID()}@example.com`;
    const token = randomBytes(24).toString("hex");
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO auth.users (name, email, email_verified) VALUES ('Test', $1, true) RETURNING id",
      [email],
    );
    const { id } = rows[0]!;
    people.push(id);
    await pool.query(
      `INSERT INTO auth.sessions (user_id, token, expires_at)
       VALUES ($1, $2, now() + interval '1 day')`,
      [id, token],
    );
    const signature = createHmac("sha256", SECRET).update(token).digest("base64");
    const cookie = `matchi.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
    return { id, email, headers: { cookie, origin: WEB } };
  };
  let callers = 0;
  const call = (
    app: FastifyInstance,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    who?: Person,
    payload?: object,
  ): Promise<LightMyRequestResponse> => {
    callers += 1;
    return app.inject({
      method,
      url: path,
      remoteAddress: `10.2.${String(callers >> 8)}.${String(callers & 255)}`,
      ...(who && { headers: who.headers }),
      ...(payload && { payload }),
    });
  };
  const begin = async (who?: Person): Promise<string> => {
    const made = await call(one.app, "POST", "/v1/agent/session", who, {});
    return made.json<{ sessionId: string }>().sessionId;
  };
  const say = (app: FastifyInstance, sessionId: string, who?: Person, turnId?: string) =>
    call(app, "POST", "/v1/agent/turn", who, { sessionId, message: "hello", turnId });
  const ledger = async (accountId: string) =>
    (
      await pool.query<{ kind: string; units: number; tokens: number; yen: number }>(
        `SELECT kind, units, tokens, yen::float8 AS yen FROM public.usage_ledger
         WHERE account_id = $1 ORDER BY ledger_id`,
        [accountId],
      )
    ).rows;
  const lastRequest = () => complete.mock.lastCall![0] as ModelRequest;
  const toolsAsked = () => (lastRequest().tools ?? []).map((tool) => tool.name);
  const systemText = () =>
    lastRequest()
      .messages.filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n");
  const stateIn = (body: string): AgentStateView => {
    const events = body
      .split("\n\n")
      .flatMap((block) => block.split("\n").filter((line) => line.startsWith("data: ")))
      .map((line) => JSON.parse(line.slice(6)) as AgentStreamEvent);
    const state = events.find((event) => event.type === "state");
    return (state as Extract<AgentStreamEvent, { type: "state" }>).state;
  };

  beforeAll(async () => {
    await pool.query(
      `INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
       VALUES ('billing', 'test', '2026-01-01')`,
    );
    await Promise.all(apps.map((app) => app.ready()));
  });
  beforeEach(() => void complete.mockResolvedValue(REPLY));
  afterEach(() => complete.mockReset());
  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
    await pool.query("DELETE FROM public.legal_clearances WHERE opinion = 'test'");
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [people]);
  });

  it("gives a free account no home tool, no homes and no home route", async () => {
    const ann = await signIn();
    const session = await begin(ann);
    // As it would be for someone whose plan has ended in the middle of a search.
    await pool.query(
      `UPDATE public.agent_sessions SET state = jsonb_set(state, '{mode}', '"homes"'), version = version + 1 WHERE id = $1`,
      [session],
    );
    const turn = await say(one.app, session, ann);
    expect(toolsAsked().filter((name) => HOME_TOOL_NAMES.includes(name))).toEqual([]);
    expect(systemText()).toContain("belongs to a paid plan");
    expect(systemText()).toContain(`Up to ${String(TURNS_A_DAY)} messages`);
    expect(systemText()).not.toContain("search_homes");
    expect(stateIn(turn.body)).toMatchObject({ mode: "areas", homes: null });
    const opened = await call(one.app, "GET", `/v1/agent/session/${session}`, ann);
    expect(opened.json()).toMatchObject({ view: { mode: "areas", homes: null } });

    // Stopping a watch stays possible.
    const refused = one.routes.filter((route) => /\/homes\/|\/push$/.test(route));
    const [stops, others] = [
      refused.filter((route) => route.startsWith("DELETE")),
      refused.filter((route) => !route.startsWith("DELETE")),
    ];
    expect(others.length).toBeGreaterThan(10);
    const ask = (route: string) => {
      const [method, path] = route.split(" ") as ["GET" | "POST" | "PUT" | "DELETE", string];
      const real = path.replace(":id", session).replace(/:(houseId|watchId)/, "1");
      const [query, body] = WELL_FORMED[path.split("/homes")[1] ?? ""] ?? ["", {}];
      return call(one.app, method, real + query, ann, method === "GET" ? undefined : body);
    };
    for (const route of others) {
      const answer = await ask(route);
      expect([answer.statusCode, answer.json<{ error: { code: string } }>().error.code], route) //
        .toEqual([403, "HOMES_NOT_IN_PLAN"]);
    }
    for (const route of stops) expect((await ask(route)).statusCode, route).toBe(204);

    await pool.query(
      "INSERT INTO public.entitlements (account_id, feature, source) VALUES ($1, 'homes', 'grant')",
      [ann.id],
    );
    const granted = await say(one.app, session, ann);
    expect(toolsAsked()).toEqual(expect.arrayContaining(HOME_TOOL_NAMES));
    expect(systemText()).not.toContain("belongs to a paid plan");
    expect(stateIn(granted.body).homes).not.toBeNull();

    await pool.query("UPDATE public.entitlements SET until = now() WHERE account_id = $1", [
      ann.id,
    ]);
    await say(one.app, session, ann);
    expect(toolsAsked()).not.toContain("search_homes");
  });

  const refusal = async (app: FastifyInstance, session: string, who?: Person) =>
    (await call(app, "GET", `/v1/agent/session/${session}/homes/list`, who)).json<{
      error: { code: string; message: string };
    }>().error;

  it("gives somebody signed out the area guide, and says what home search needs", async () => {
    const session = await begin();
    expect((await say(one.app, session)).body).toContain("Noted.");
    expect(toolsAsked().filter((name) => HOME_TOOL_NAMES.includes(name))).toEqual([]);
    expect(toolsAsked()).toContain("recommend");
    expect(systemText()).toContain("say that home search needs an account and a plan");
    expect(await refusal(one.app, session)).toEqual({
      code: "HOMES_NOT_IN_PLAN",
      message: "Home search needs an account and a plan.",
    });
  });

  it("opens home search to one account by hand, with no billing and no legal record", async () => {
    const [owner, other] = [await signIn(), await signIn()];
    await pool.query("DELETE FROM public.legal_clearances WHERE opinion = 'test'");
    try {
      await pool.query(
        "INSERT INTO public.entitlements (account_id, feature, source) VALUES ($1, 'homes', 'grant')",
        [owner.id],
      );
      const session = await begin(owner);
      for (let i = 0; i <= TURNS_A_DAY; i++) {
        expect((await say(trial.app, session, owner)).statusCode).toBe(200);
      }
      expect(toolsAsked()).toEqual(expect.arrayContaining(HOME_TOOL_NAMES));
      expect(systemText()).not.toContain("PLAN.");
      for (const who of [other, undefined]) {
        const theirs = await begin(who);
        await say(trial.app, theirs, who);
        expect(toolsAsked().filter((name) => HOME_TOOL_NAMES.includes(name))).toEqual([]);
        expect(systemText()).toContain("home search isn’t open to everyone yet");
        expect(systemText()).not.toContain("paid plan");
        expect(await refusal(trial.app, theirs, who)).toMatchObject({
          message: "Home search isn’t open to everyone yet.",
        });
      }
    } finally {
      await pool.query(
        `INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
         VALUES ('billing', 'test', '2026-01-01')`,
      );
    }
  });

  it("tells an account its plan, its limits and what it has used", async () => {
    const fay = await signIn();
    await say(one.app, await begin(fay), fay);
    const plan = async (app: FastifyInstance) =>
      (await call(app, "GET", "/v1/me", fay)).json<{ plan: object }>().plan;
    expect(await plan(one.app)).toEqual({
      homeSearch: false,
      uses: [
        { kind: "turn", most: TURNS_A_DAY, per: "day", used: 1 },
        { kind: "taste", most: 40, per: "day", used: 0 },
        { kind: "check", most: 20, per: "hour", used: 0 },
      ],
    });
    expect(await plan(unbilled.app)).toEqual({ homeSearch: true, uses: [] });
  });

  it("changes nothing while billing is off", async () => {
    const bob = await signIn();
    for (const [app, who] of [
      [unbilled.app, undefined],
      [unbilled.app, bob],
    ] as const) {
      const session = await begin(who);
      for (let i = 0; i <= TURNS_A_DAY; i++) {
        expect((await say(app, session, who)).statusCode).toBe(200);
      }
      expect(toolsAsked()).toEqual(expect.arrayContaining(HOME_TOOL_NAMES));
      expect(systemText()).not.toContain("PLAN.");
      const list = await call(app, "GET", `/v1/agent/session/${session}/homes/list`, who);
      expect(list.statusCode, list.body).toBe(200);
    }
    // What it cost is still known.
    expect(await ledger(bob.id)).toHaveLength(TURNS_A_DAY + 1);
  });

  it("lets no more than the limit through when many arrive at once on two servers", async () => {
    const cat = await signIn();
    const sessions = await Promise.all(Array.from({ length: 10 }, () => begin(cat)));
    complete.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return REPLY;
    });
    const answers = await Promise.all(
      sessions.map((session, i) => say(i % 2 === 0 ? one.app : two.app, session, cat)),
    );
    const refused = answers.filter((answer) => answer.statusCode === 429);
    expect(answers.filter((answer) => answer.statusCode === 200)).toHaveLength(TURNS_A_DAY);
    expect(refused).toHaveLength(sessions.length - TURNS_A_DAY);
    expect(refused[0]!.json()).toMatchObject({
      error: { code: "DAILY_LIMIT", message: expect.stringContaining("today’s 3 messages") },
    });
    expect(complete).toHaveBeenCalledTimes(TURNS_A_DAY);
    expect(await ledger(cat.id)).toEqual(
      Array.from({ length: TURNS_A_DAY }, () => ({
        kind: "turn",
        units: 1,
        tokens: 20_500,
        yen: TURN_YEN,
      })),
    );
  });

  it("counts exactly, also when every count starts at the same moment", async () => {
    const { id } = await signIn();
    // So that no request waits for its connection.
    await Promise.all(Array.from({ length: 12 }, () => pool.query("SELECT pg_sleep(0.05)")));
    const limit = { most: 5, per: "hour" } as const;
    const held = await Promise.all(
      Array.from({ length: 12 }, () => reserveUse(pool, id, "check", limit)),
    );
    expect(held.filter((one) => one !== null)).toHaveLength(limit.most);
  });

  it("counts a retried turn once and a failed one not at all", async () => {
    const dan = await signIn();
    const session = await begin(dan);
    const turnId = randomUUID();
    const counted = async () => (await ledger(dan.id)).reduce((sum, row) => sum + row.units, 0);

    for (let i = 0; i <= TURNS_A_DAY; i++) {
      complete.mockRejectedValueOnce(new Error("model down"));
      const failed = await say(one.app, session, dan, turnId);
      expect(failed.body).toContain("event: error");
    }
    expect(await counted()).toBe(0);

    const twice = await Promise.all([
      say(one.app, session, dan, turnId),
      say(two.app, session, dan, turnId),
    ]);
    expect(twice.map((answer) => answer.statusCode)).toContain(200);
    const again = await say(two.app, session, dan, turnId);
    expect(again.body).toContain("Noted.");
    expect(await counted()).toBe(1);

    // A server that died in the middle of a turn: its place is free again after a while.
    await pool.query(
      `INSERT INTO public.usage_ledger (account_id, kind, at)
       SELECT $1, 'turn_started', now() - interval '76 seconds' FROM generate_series(1, 5)`,
      [dan.id],
    );
    expect((await say(one.app, session, dan)).statusCode).toBe(200);
  });

  it("keeps what a deleted account cost, under no name", async () => {
    const eve = await signIn();
    await say(one.app, await begin(eve), eve);
    const nameless = async () =>
      (
        await pool.query<{ yen: number }>(
          `SELECT coalesce(sum(yen), 0)::float8 AS yen FROM public.usage_ledger
           WHERE account_id IS NULL AND kind = 'turn'`,
        )
      ).rows[0]!.yen;
    const before = await nameless();
    await deleteAccount(pool, eve, () => Promise.resolve());
    expect(await ledger(eve.id)).toEqual([]);
    expect((await nameless()) - before).toBeCloseTo(TURN_YEN, 4);
  });
});
