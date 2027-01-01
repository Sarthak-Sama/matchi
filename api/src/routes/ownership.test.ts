import { createHmac, randomBytes, randomUUID } from "node:crypto";

import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Memories } from "../agent/memories.js";
import { deleteExpiredSessions } from "../agent/session-store-pg.js";
import { buildApp } from "../application.js";
import { storeUpload } from "../homes/uploads.js";
import { emptyGraphs, testConfig } from "../test-support/fixtures.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const pool = new Pool({ connectionString: url, max: 6 });
afterAll(() => pool.end());

const { memory, complete } = vi.hoisted(() => ({ memory: { isBroken: false }, complete: vi.fn() }));
vi.mock("../agent/model-client.js", async (original) => ({
  ...(await original<object>()),
  createModelClientFromEnv: () => ({ complete }),
}));
vi.mock("../agent/feature-store.js", async (original) => ({
  ...(await original<object>()),
  loadLatestRelease: () => Promise.resolve(null),
  loadFeatureStore: () =>
    Promise.resolve({
      areas: ["a", "b", "c"].map((id, i) => ({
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
        ["c", 2],
      ]),
      params: { rentElasticity: 0.36, layoutAreaSqm: { "1K": 24 } },
      columnComments: {},
      sources: {},
      aliases: [],
      release: null,
      schemaVersion: null,
    }),
}));
vi.mock("../agent/memories.js", async (original) => {
  const real = await original<typeof import("../agent/memories.js")>();
  return {
    ...real,
    createMemories: (...args: Parameters<typeof real.createMemories>): Memories => {
      const memories = real.createMemories(...args);
      const unlessBroken = <T>(work: () => Promise<T>): Promise<T> =>
        memory.isBroken ? Promise.reject(new Error("no memory today")) : work();
      return {
        ...memories,
        recall: (...given) => unlessBroken(() => memories.recall(...given)),
        keep: (...given) => unlessBroken(() => memories.keep(...given)),
      };
    },
  };
});

const WEB = "http://localhost:3000";
const SECRET = randomUUID() + randomUUID();
const REPLY = { text: "Noted.", toolCalls: [], ms: 1, finishReason: "stop", usage: null };

type Method = "GET" | "POST" | "PUT" | "DELETE";
interface Target {
  session: string;
  memory: string;
  upload?: string;
  inquiry?: string;
}
interface Ask {
  url: string;
  payload?: object;
}

const at = (path: string, payload?: object) => (t: Target) => ({
  url: `/v1/agent/session/${t.session}${path}`,
  payload,
});
const WORDS = { items: [{ type: "direction", feature: "green_space", sign: 1 }] };
const PUSH = {
  endpoint: "https://fcm.googleapis.com/fcm/send/x",
  keys: {
    p256dh: randomBytes(65).toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  },
};
const ADDED = {
  via: "paste",
  sourceUrl: "https://listing.invalid/1",
  seenAt: "2026-12-01T00:00:00Z",
  rooms: [{ label: "201", layout: "1K", sizeSqm: 25, rentYen: 80_000 }],
};
const UPDATES = "?cursor=2026-12-01T00:00:00Z&since=2026-12-01T00:00:00Z&total=0";

// One well-formed request for every route that takes a conversation's id, or the id of something
// that belongs to somebody. A route missing from here and from NOBODYS fails the first test.
const SOMEBODYS: Record<string, (t: Target) => Ask> = {
  "POST /v1/agent/turn": (t) => ({
    url: "/v1/agent/turn",
    payload: { sessionId: t.session, message: "hello" },
  }),
  "POST /v1/agent/events": (t) => ({
    url: "/v1/agent/events",
    payload: { items: [{ sessionId: t.session, kind: "open" }] },
  }),
  "POST /v1/agent/session": (t) => ({
    url: "/v1/agent/session",
    payload: { fromId: t.session },
  }),
  "GET /v1/agent/session/:id": at(""),
  "PUT /v1/agent/session/:id/profile": at("/profile", { anchors: [] }),
  "POST /v1/agent/session/:id/evidence": at("/evidence", WORDS),
  "PUT /v1/agent/session/:id/evidence/:evidenceId": at("/evidence/ev1", { strength: "weak" }),
  "DELETE /v1/agent/evidence/:id": (t) => ({
    url: `/v1/agent/evidence/ev1?sessionId=${t.session}`,
  }),
  "POST /v1/agent/session/:id/resolve-conflict": at("/resolve-conflict", {
    keepId: "ev1",
    dropId: "ev2",
  }),
  "POST /v1/agent/session/:id/recommend": at("/recommend", {}),
  "POST /v1/agent/session/:id/why-not": at("/why-not", { localityId: "a" }),
  "POST /v1/agent/session/:id/compare": at("/compare", { a: "a", b: "b" }),
  "POST /v1/agent/session/:id/relax": at("/relax"),
  "GET /v1/agent/session/:id/outcome": at("/outcome"),
  "PUT /v1/agent/session/:id/outcome": at("/outcome", { consent: false }),
  "POST /v1/agent/session/:id/homes/evidence": at("/homes/evidence", {
    kind: "choose",
    houseId: "1",
  }),
  "GET /v1/agent/session/:id/homes/list": at("/homes/list"),
  "GET /v1/agent/session/:id/homes/doors": at("/homes/doors"),
  "POST /v1/agent/session/:id/homes/look": at("/homes/look", {}),
  "GET /v1/agent/session/:id/homes/updates": at(`/homes/updates${UPDATES}`),
  "POST /v1/agent/session/:id/homes/:houseId/report": at("/homes/1/report", {
    what: "there",
    roomId: "1",
  }),
  "POST /v1/agent/session/:id/homes/rerank": at("/homes/rerank"),
  "POST /v1/agent/session/:id/homes/added": at("/homes/added", ADDED),
  "POST /v1/agent/session/:id/homes/added/read": at("/homes/added/read", { image: "x" }),
  "POST /v1/agent/session/:id/homes/added/photos": at("/homes/added/photos", {
    homeId: "m:x",
    crops: ["x"],
  }),
  "GET /v1/agent/session/:id/homes/:houseId": at("/homes/1"),
  "GET /v1/agent/session/:id/homes/saved": at("/homes/saved"),
  "GET /v1/agent/session/:id/homes/watches": at("/homes/watches"),
  "PUT /v1/agent/session/:id/homes/watches/:houseId": at("/homes/watches/top3"),
  "DELETE /v1/agent/session/:id/homes/watches/:houseId": at("/homes/watches/top3"),
  "DELETE /v1/agent/session/:id/homes/watches/by-id/:watchId": at("/homes/watches/by-id/1"),
  "POST /v1/agent/session/:id/push": at("/push", PUSH),
  "POST /v1/agent/session/:id/claim": at("/claim"),
  "DELETE /v1/agent/sessions/:id": (t) => ({ url: `/v1/agent/sessions/${t.session}` }),
  "DELETE /v1/me/memories/:id": (t) => ({ url: `/v1/me/memories/${t.memory}` }),
  "GET /v1/agent/session/:id/homes/style": at("/homes/style"),
  "POST /v1/taste/uploads": (t) => ({
    url: "/v1/taste/uploads",
    payload: { sessionId: t.session, image: tinyPng() },
  }),
  "GET /v1/taste/uploads/:id": (t) => ({ url: `/v1/taste/uploads/${t.upload ?? ""}` }),
  "DELETE /v1/taste/uploads/:id": (t) => ({ url: `/v1/taste/uploads/${t.upload ?? ""}` }),
  "POST /v1/me/inquiries": (t) => ({
    url: "/v1/me/inquiries",
    payload: { sessionId: t.session, houseId: "1" },
  }),
  "GET /v1/me/inquiries/:id": (t) => ({ url: `/v1/me/inquiries/${t.inquiry ?? ""}` }),
  "PUT /v1/me/inquiries/:id": (t) => ({
    url: `/v1/me/inquiries/${t.inquiry ?? ""}`,
    payload: { subject: "x", body: "x" },
  }),
  "DELETE /v1/me/inquiries/:id": (t) => ({ url: `/v1/me/inquiries/${t.inquiry ?? ""}` }),
  "POST /v1/me/inquiries/:id/approve": (t) => ({
    url: `/v1/me/inquiries/${t.inquiry ?? ""}/approve`,
    payload: { fingerprint: "0".repeat(64) },
  }),
};
const SIGN_IN_FIRST = new Set([
  "POST /v1/me/inquiries",
  "GET /v1/me/inquiries/:id",
  "PUT /v1/me/inquiries/:id",
  "DELETE /v1/me/inquiries/:id",
  "POST /v1/me/inquiries/:id/approve",
  "POST /v1/agent/session/:id/claim",
  "DELETE /v1/me/memories/:id",
  "GET /v1/taste/uploads/:id",
  "DELETE /v1/taste/uploads/:id",
]);

// A picture as far as its header goes, with a comment that must not be kept.
function tinyPng(): string {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
  };
  const size = Buffer.from([0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const note = chunk("tEXt", Buffer.from("taken at home"));
  return Buffer.concat([head, chunk("IHDR", size), note, chunk("IEND", Buffer.alloc(0))]).toString(
    "base64",
  );
}

// Routes that take no id of anybody's. The cleanup asks for the cron secret.
const NOBODYS = new Set([
  "GET /health",
  "GET /v1/stations",
  "GET /v1/places",
  "POST /v1/optimize",
  "GET /v1/neighborhoods/:stationGroupId",
  "GET /v1/localities",
  "GET /v1/localities/:localityId",
  "GET /v1/data-status",
  "GET /v1/agent/areas/:localityId/profile",
  "GET /v1/agent/cleanup",
  // Whoever holds the link in the email may stop those emails, signed in or not.
  "GET /v1/email-alerts/unsubscribe/:token",
  "POST /v1/email-alerts/unsubscribe/:token",
]);

interface Person {
  id: string;
  email: string;
  headers: Record<string, string>;
}

const people: string[] = [];

async function signIn(): Promise<Person> {
  const email = `${randomUUID()}@example.com`;
  const token = randomBytes(24).toString("hex");
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO auth.users (name, email, email_verified) VALUES ('Test', $1, true) RETURNING id",
    [email],
  );
  const { id } = rows[0]!;
  people.push(id);
  await pool.query(
    `INSERT INTO auth.sessions (user_id, token, expires_at, user_agent)
     VALUES ($1, $2, now() + interval '1 day', 'says-sessions')`,
    [id, token],
  );
  const signature = createHmac("sha256", SECRET).update(token).digest("base64");
  const cookie = `matchi.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
  return { id, email, headers: { cookie, origin: WEB } };
}

function build(ACCOUNTS_ENABLED = true): { app: FastifyInstance; routes: string[] } {
  const app = buildApp({
    config: testConfig({
      ACCOUNTS_ENABLED,
      CORS_ORIGIN: WEB,
      API_BASE_URL: "http://localhost:4000",
      AUTH_SECRET: SECRET,
      HOMES_ENABLED: true,
      ALERTS_ENABLED: true,
      VAPID_PUBLIC_KEY: "k".repeat(87),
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
}

describe.skipIf(!isLocal)("who a conversation belongs to", () => {
  const { app, routes } = build();
  const sourceId = `ownership-${randomUUID().slice(0, 8)}`;
  let ann: Person;
  let bob: Person;

  // Each caller has its own address, because some routes allow few requests a minute.
  let callers = 0;
  const call = (
    method: Method,
    { url: path, payload }: Ask,
    who?: Person,
  ): Promise<LightMyRequestResponse> => {
    callers += 1;
    const options: InjectOptions = {
      method,
      url: path,
      remoteAddress: `10.1.${String(callers >> 8)}.${String(callers & 255)}`,
      ...(who && { headers: who.headers }),
      ...(payload && { payload }),
    };
    return app.inject(options);
  };
  const ask = (route: string, target: Target, who?: Person): Promise<LightMyRequestResponse> =>
    call(route.split(" ")[0] as Method, SOMEBODYS[route]!(target), who);
  const begin = async (who?: Person): Promise<string> => {
    const answer = await call("POST", { url: "/v1/agent/session", payload: {} }, who);
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<{ sessionId: string }>().sessionId;
  };
  const isHidden = (answer: LightMyRequestResponse): boolean =>
    answer.statusCode === 404 && answer.body.includes("SESSION_NOT_FOUND");

  beforeAll(async () => {
    complete.mockResolvedValue(REPLY);
    [ann, bob] = [await signIn(), await signIn()];
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Test', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', true)`,
      [sourceId],
    );
    await pool.query(
      `WITH h AS (
         INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
         VALUES ($1, '/a', 'Test', 'テスト', 'https://homes.invalid/a', 'share_house')
         RETURNING house_id)
       INSERT INTO public.rooms (house_id, source_key, room_type, fees, unknown_fees, status,
         first_seen_at, last_seen_at)
       SELECT house_id, '1', 'private', '{}', 9, 'closed', now(), now() FROM h`,
      [sourceId],
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [people]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [sourceId]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [sourceId]);
  });

  // Every table that names an account or a conversation, asked of the database itself. A column
  // counts by what it refers to or, where nothing says so, by its name.
  const tablesWithIds = async (): Promise<string[]> => {
    const { rows } = await pool.query<{ name: string }>(
      `SELECT DISTINCT n.nspname || '.' || c.relname AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
         AND (a.attname ~ '(^|_)(account|session|user)_id$'
           OR (n.nspname, c.relname) IN (('auth','users'), ('public','agent_sessions'))
           OR EXISTS (SELECT 1 FROM pg_constraint f WHERE f.conrelid = c.oid AND f.contype = 'f'
                AND a.attnum = ANY(f.conkey)
                AND f.confrelid IN ('auth.users'::regclass, 'public.agent_sessions'::regclass)))
       ORDER BY 1`,
    );
    return rows.map((row) => row.name);
  };
  // Looks at whole rows, so an id inside a JSON column is found too.
  const rowsNaming = async (ids: readonly string[]): Promise<Record<string, string[]>> => {
    const { rows: tables } = await pool.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1`,
    );
    const found: Record<string, string[]> = {};
    for (const { name } of tables) {
      const { rows } = await pool.query<{ row: string }>(
        `SELECT t::text AS row FROM ${name} t WHERE t::text LIKE ANY($1) ORDER BY 1`,
        [ids.map((id) => `%${id}%`)],
      );
      if (rows.length > 0) found[name] = rows.map(({ row }) => row);
    }
    return found;
  };

  it("answers 404 on every route to anyone but the owner, and changes nothing", async () => {
    const known = (route: string): boolean =>
      route in SOMEBODYS ||
      NOBODYS.has(route) ||
      route.includes(" /v1/auth/") ||
      /^\w+ \/v1\/me(\/\w+)?$/.test(route);
    expect(routes.filter((route) => !known(route))).toEqual([]);
    const covered = routes.filter((route) => route in SOMEBODYS);
    expect(covered.length).toBe(Object.keys(SOMEBODYS).length);

    const session = await begin(ann);
    await call("POST", at("/homes/added", ADDED)({ session, memory: "" }), ann);
    await call("PUT", at("/homes/watches/top3")({ session, memory: "" }), ann);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.memories (account_id, item, item_key) VALUES ($1, '{}', 'x')
       RETURNING memory_id AS id`,
      [ann.id],
    );
    const picture = await storeUpload(pool, ann.id, tinyPng());
    const { rows: inquiries } = await pool.query<{ id: string }>(
      `INSERT INTO public.inquiries (account_id, home_name, to_address, to_found_on, reply_to,
         subject, body) VALUES ($1, 'x', 'x@x.invalid', 'https://x.invalid', 'x' || gen_random_uuid(), 'x', 'x')
       RETURNING inquiry_id AS id`,
      [ann.id],
    );
    const target = {
      session,
      memory: rows[0]!.id,
      upload: picture!.uploadId,
      inquiry: inquiries[0]!.id,
    };
    const before = await rowsNaming([session, ann.id]);
    expect(Object.keys(before)).toContain("public.member_homes");

    for (const route of covered) {
      expect((await ask(route, target, bob)).statusCode, `Bob: ${route}`).toBe(404);
      const nobody = SIGN_IN_FIRST.has(route) ? 401 : 404;
      expect((await ask(route, target)).statusCode, `nobody: ${route}`).toBe(nobody);
    }
    expect(await rowsNaming([session, ann.id])).toEqual(before);

    const uploads = "GET /v1/taste/uploads/:id";
    expect((await ask(uploads, target, ann)).json()).toEqual(picture);
    expect((await ask("DELETE /v1/taste/uploads/:id", target, ann)).statusCode).toBe(204);
    expect((await ask(uploads, target, ann)).statusCode).toBe(404);

    // Nor through a conversation of his own.
    const { rows: homes } = await pool.query<{ id: string }>(
      "SELECT member_home_id AS id FROM public.member_homes WHERE session_id = $1",
      [session],
    );
    const his = { session: await begin(bob), memory: "" };
    const home = await call("GET", at(`/homes/m:${homes[0]!.id}`)(his), bob);
    expect(home.statusCode).toBe(404);
  });

  it("opens every route to the owner, and an unowned conversation to anyone with its id", async () => {
    const [owned, unowned] = [await begin(ann), await begin()];
    // These two end the conversation or give it an owner.
    const needsItsOwn = /claim|sessions\/:id/;
    for (const route of routes.filter((one) => one in SOMEBODYS && !/\/me\/|\/taste\//.test(one))) {
      const isLast = needsItsOwn.test(route);
      for (const [who, shared] of [
        [ann, owned],
        [undefined, unowned],
        [bob, unowned],
      ] as const) {
        const session = isLast ? await begin(shared === owned ? ann : undefined) : shared;
        const answer = await ask(route, { session, memory: "" }, who);
        const label = `${who?.email ?? "nobody"}: ${route} ${answer.body}`;
        expect(isHidden(answer), label).toBe(false);
        expect(answer.statusCode, label).toBeLessThan(500);
      }
    }
  }, 20_000);

  it("asks for a sign-in on every route about oneself", async () => {
    for (const route of routes.filter((one) => one.includes(" /v1/me"))) {
      const [method, path] = route.split(" ") as [Method, string];
      const answer = await call(method, { url: path.replace(":id", randomUUID()) });
      expect(answer.statusCode, route).toBe(401);
    }
  });

  it("gives an unowned conversation to one of two people who claim it at once", async () => {
    const [cat, dan] = [await signIn(), await signIn()];
    const session = await begin();
    const target = { session, memory: "" };
    await ask("PUT /v1/agent/session/:id/homes/watches/:houseId", target);
    await ask("POST /v1/agent/session/:id/evidence", target);
    await call("POST", {
      url: "/v1/agent/turn",
      payload: { sessionId: session, message: "Two rooms near a  river" },
    });
    const claim = "POST /v1/agent/session/:id/claim";
    expect((await ask(claim, target)).statusCode).toBe(401);

    const [byCat, byDan] = await Promise.all([ask(claim, target, cat), ask(claim, target, dan)]);
    expect([byCat.statusCode, byDan.statusCode].sort()).toEqual([204, 404]);
    const [winner, loser] = byCat.statusCode === 204 ? [cat, dan] : [dan, cat];
    const { rows } = await pool.query(
      `SELECT account_id FROM public.watches WHERE session_id = $1
       UNION ALL SELECT account_id FROM public.memories WHERE source_session = $1`,
      [session],
    );
    expect(rows).toEqual([{ account_id: winner.id }, { account_id: winner.id }]);

    expect((await ask(claim, target, loser)).statusCode).toBe(404);
    expect((await ask(claim, target, winner)).statusCode).toBe(204);
    expect((await ask("GET /v1/agent/session/:id", target)).statusCode).toBe(404);

    const newer = await begin(winner);
    const opened = await ask("GET /v1/agent/session/:id", { session: newer, memory: "" }, winner);
    const { evidence } = opened.json<{ view: { evidence: { id: string }[] } }>().view;
    expect(evidence.map(({ id }) => id.slice(0, 2))).toEqual(["m_"]);
    const listFor = async (who: Person) =>
      (await call("GET", { url: "/v1/me/sessions" }, who)).json<{
        sessions: { id: string; title: string | null }[];
      }>().sessions;
    const list = await listFor(winner);
    expect(list.slice(0, 2)).toMatchObject([
      { id: newer, title: null },
      { id: session, title: "Two rooms near a river" },
    ]);
    expect((await listFor(loser)).map(({ id }) => id)).not.toContain(session);
  });

  it("carries on without memory when recalling or keeping fails", async () => {
    memory.isBroken = true;
    try {
      const target = { session: await begin(ann), memory: "" };
      const turn = await ask("POST /v1/agent/turn", target, ann);
      expect(turn.body).toContain("event: done");
      expect(turn.body).not.toContain("event: error");
      const { statusCode } = await ask("POST /v1/agent/session/:id/evidence", target, ann);
      expect(statusCode).toBe(200);
      const kept = await ask("GET /v1/agent/session/:id", target, ann);
      expect(kept.json<{ turns: unknown[] }>().turns).toHaveLength(2);
    } finally {
      memory.isBroken = false;
    }
  });

  it("makes a copy for a share link that anyone can open", async () => {
    const payload = { fromId: await begin(ann) };
    const made = await call("POST", { url: "/v1/agent/session", payload }, ann);
    const { sessionId } = made.json<{ sessionId: string }>();
    const target = { session: sessionId, memory: "" };
    expect((await ask("GET /v1/agent/session/:id", target)).statusCode).toBe(200);
  });

  it("leaves what was said in other conversations out of a share link", async () => {
    const from = await begin(ann);
    const [there, here] = ["quiet because of my night shifts", "a landlord who speaks English"];
    await pool.query(
      `UPDATE public.agent_sessions SET version = version + 1,
         state = jsonb_set(state, '{profile,home}', $2::jsonb)
       WHERE id = $1`,
      [from, JSON.stringify({ types: [], openWishes: [there, here] })],
    );
    await pool.query(
      `INSERT INTO public.memory_recalls (session_id, item_key, memory_id, item)
       VALUES ($1, $2, gen_random_uuid(), '{}')`,
      [from, `profile:openWish:${there}`],
    );
    const made = await call("POST", { url: "/v1/agent/session", payload: { fromId: from } }, ann);
    expect(made.body).toContain(here);
    expect(made.body).not.toContain(there);
  });

  it("cleans up only conversations that belong to nobody", async () => {
    const [owned, unowned, watched, oldWatched] = [
      await begin(ann),
      await begin(),
      await begin(),
      await begin(),
    ];
    for (const id of [watched, oldWatched]) {
      await pool.query("INSERT INTO public.watches (session_id, kind) VALUES ($1, 'top3')", [id]);
    }
    const all = [owned, unowned, watched, oldWatched];
    await pool.query(
      `UPDATE public.agent_sessions SET updated_at = now() - make_interval(days => t.days)
       FROM unnest($1::uuid[], $2::int[]) AS t(session, days) WHERE id = t.session`,
      [all, [400, 8, 30, 61]],
    );
    await deleteExpiredSessions(pool);
    const { rows } = await pool.query<{ id: string }>(
      "SELECT id FROM public.agent_sessions WHERE id = ANY($1::uuid[])",
      [all],
    );
    expect(rows.map(({ id }) => id).sort()).toEqual([owned, watched].sort());
    // A watch left behind would be asked about by the worker's own tests, in the same database.
    await pool.query("DELETE FROM public.agent_sessions WHERE id = $1", [watched]);
  });

  // One row for every table that names an account ($1) or a conversation ($2), and what the export
  // then says. A new table without a line here fails the test: add one, and export its rows or
  // write null. Whatever must never be told contains "secret".
  const SEEDS: Record<string, { sql?: string; says: string | null }> = {
    "auth.users": { says: "@example.com" },
    "auth.sessions": { says: "says-sessions" },
    "auth.accounts": {
      sql: `INSERT INTO auth.accounts (user_id, provider_id, account_id, access_token)
            VALUES ($1, 'google', 'says-google-' || $2::text, 'secret-oauth')`,
      says: "says-google",
    },
    "auth.passkeys": {
      sql: `INSERT INTO auth.passkeys (user_id, name, public_key, credential_id, counter,
              device_type, backed_up)
            VALUES ($1, 'says-passkey', 'secret-key', 'secret-' || $2::text, 0, 'x', true)`,
      says: "says-passkey",
    },
    "public.agent_sessions": {
      sql: `UPDATE public.agent_sessions SET title = 'says-title' WHERE id = $2 AND account_id = $1`,
      says: "says-title",
    },
    "public.agent_events": {
      sql: `INSERT INTO public.agent_events (session_id, kind, payload)
            SELECT $2::uuid, 'open', '{"areaId":"says-event"}' WHERE $1::uuid IS NOT NULL`,
      says: "says-event",
    },
    "public.session_outcomes": {
      sql: `INSERT INTO public.session_outcomes (session_id, profile, evidence, engine_seed, final_pick)
            SELECT $2::uuid, '{}', '[]', 1, 'says-outcome' WHERE $1::uuid IS NOT NULL`,
      says: "says-outcome",
    },
    "public.availability_checks": {
      sql: `INSERT INTO public.availability_checks (room_id, method, session_id, result)
            SELECT max(room_id), 'member', $2::uuid, 'says-report' FROM public.rooms
            WHERE $1::uuid IS NOT NULL`,
      says: "says-report",
    },
    "public.alert_preferences": {
      sql: `INSERT INTO public.alert_preferences (account_id, email, updated_at)
            SELECT $1::uuid, true, '2020-06-07T12:00Z' WHERE $2::uuid IS NOT NULL`,
      says: "2020-06-07",
    },
    "public.entitlements": {
      sql: `INSERT INTO public.entitlements (account_id, feature, source)
            SELECT $1::uuid, 'says-entitlement', 'grant' WHERE $2::uuid IS NOT NULL`,
      says: "says-entitlement",
    },
    "public.subscriptions": {
      sql: `INSERT INTO public.subscriptions (account_id, customer_id, subscription_id, state,
              paid_until)
            VALUES ($1, 'secret-customer-' || $2::text, 'secret-' || $2::text, 'ended',
              '2032-03-04')`,
      says: "2032-03-04",
    },
    "public.mail_doors": {
      sql: `INSERT INTO public.mail_doors (token, account_id, until)
            VALUES ('secret-door-' || $2::text, $1, '2031-02-03')`,
      says: "2031-02-03",
    },
    "public.mail_door_mails": {
      sql: `INSERT INTO public.mail_door_mails (mail_id, account_id, token, message)
            VALUES ('m', $1, 'secret-door-' || $2::text, '{"text":"says-door-mail"}')`,
      says: "says-door-mail",
    },
    "public.inquiries": {
      sql: `INSERT INTO public.inquiries (account_id, session_id, home_name, to_address,
              to_found_on, reply_to, subject, body)
            VALUES ($1, $2, 'x', 'x@x.invalid', 'https://x.invalid', 'secret-reply-address', 'x',
              'says-inquiry')`,
      says: "says-inquiry",
    },
    "public.inquiry_messages": {
      sql: `INSERT INTO public.inquiry_messages (mail_id, inquiry_id, body)
            SELECT 'm', inquiry_id, 'says-reply ' || $2::text FROM public.inquiries
            WHERE account_id = $1`,
      says: "says-reply",
    },
    "public.member_homes": {
      sql: `INSERT INTO public.member_homes (member_home_id, session_id, via, seen_at, home)
            SELECT gen_random_uuid(), $2::uuid, 'paste', now(), '{"told":"says-added"}'
            WHERE $1::uuid IS NOT NULL`,
      says: "says-added",
    },
    "public.memories": {
      sql: `INSERT INTO public.memories (account_id, source_session, item, item_key)
            VALUES ($1, $2, '{"says":"says-memory"}', 'k')`,
      says: "says-memory",
    },
    // What was recalled into a conversation: already in its evidence and profile.
    "public.memory_recalls": {
      sql: `INSERT INTO public.memory_recalls (session_id, item_key, memory_id, item)
            VALUES ($2, 'k', $1, '{}')`,
      says: null,
    },
    "public.watches": {
      sql: `INSERT INTO public.watches (account_id, session_id, kind, name)
            VALUES ($1, $2, 'top3', 'says-watch')`,
      says: "says-watch",
    },
    "public.notifications": {
      sql: `INSERT INTO public.notifications (session_id, kind, dedupe_key, channel, state, url,
              opened_at)
            SELECT $2::uuid, 'top3', 'k', 'page', 'page', 'says-alert', now()
            WHERE $1::uuid IS NOT NULL`,
      says: "says-alert",
    },
    "public.push_subscriptions": {
      sql: `INSERT INTO public.push_subscriptions (session_id, endpoint, p256dh, auth, created_at)
            SELECT $2::uuid, 'secret-endpoint', 'secret-p', 'secret-a', '2021-04-05'
            WHERE $1::uuid IS NOT NULL`,
      says: "2021-04-05",
    },
    "public.taste_uploads": {
      sql: `INSERT INTO public.taste_uploads (account_id, image, mime)
            SELECT $1::uuid, 'picture', 'image/png' WHERE $2::uuid IS NOT NULL`,
      says: `data:image/png;base64,${Buffer.from("picture").toString("base64")}`,
    },
    "public.usage_ledger": {
      sql: `INSERT INTO public.usage_ledger (account_id, kind)
            SELECT $1::uuid, 'says-usage' WHERE $2::uuid IS NOT NULL`,
      says: "says-usage",
    },
    "public.wish_answers": {
      sql: `INSERT INTO public.wish_answers (session_id, room_id, wish, advert_hash, answer)
            SELECT $2::uuid, '1', 'says-wish', 'h', 'yes' WHERE $1::uuid IS NOT NULL`,
      says: "says-wish",
    },
  };

  it("exports what names the account, then deletes all of it, also under a turn in flight", async () => {
    const person = await signIn();
    const session = await begin(person);
    const target = { session, memory: "" };
    for (const { sql } of Object.values(SEEDS)) {
      if (sql) await pool.query(sql, [person.id, session]);
    }
    await pool.query(
      `INSERT INTO auth.verifications (identifier, value, expires_at)
       VALUES ('secret-link', $1, now() + interval '1 hour')`,
      [JSON.stringify({ email: person.email })],
    );
    const tables = await tablesWithIds();
    expect(tables).toEqual(expect.arrayContaining(["public.agent_events", "auth.sessions"]));
    const ids = [person.id, session, person.email];
    const before = await rowsNaming(ids);
    expect(tables.filter((table) => !(table in before && table in SEEDS))).toEqual([]);

    const file = await call("GET", { url: "/v1/me/export" }, person);
    expect(file.statusCode).toBe(200);
    for (const { says } of Object.values(SEEDS)) if (says) expect(file.body).toContain(says);
    expect(file.body).not.toContain("secret");
    const { rows: tokens } = await pool.query<{ token: string }>(
      "SELECT token FROM auth.sessions WHERE user_id = $1",
      [person.id],
    );
    expect(file.body).not.toContain(tokens[0]!.token);

    const other = await begin(ann);
    let finish!: () => void;
    const thinking = new Promise<void>((started) => {
      complete.mockImplementationOnce(async () => {
        started();
        await new Promise<void>((resolve) => (finish = resolve));
        return REPLY;
      });
    });
    const turn = ask("POST /v1/agent/turn", target, person);
    await thinking;
    expect((await call("DELETE", { url: "/v1/me" }, person)).statusCode).toBe(204);
    finish();
    expect((await turn).body).toContain("SESSION_SAVE_FAILED");
    // What an open page may still send.
    const late = await ask("POST /v1/agent/events", target, person);
    expect(late.statusCode).toBe(202);
    expect((await ask("PUT /v1/agent/session/:id/outcome", target, person)).statusCode).toBe(404);

    expect(await rowsNaming(ids)).toEqual({});
    expect((await call("GET", { url: "/v1/me" }, person)).statusCode).toBe(401);
    expect(await rowsNaming([other])).not.toEqual({});
  });

  it("has none of this while accounts are off", async () => {
    const off = build(false);
    await off.app.ready();
    expect(off.routes.filter((route) => /\/v1\/(me|auth)|claim/.test(route))).toEqual([]);
    await off.app.close();
  });
});
