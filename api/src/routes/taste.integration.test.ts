import rateLimit from "@fastify/rate-limit";
import {
  createEngine,
  UNKNOWN_FEES,
  type AgentStateView,
  type AreaFeatures,
  type HomeVector,
  type HomeQuestion,
  type StylePicture,
} from "@tokyo/shared";
import type { JobSpec, Versioned } from "@tokyo/shared/server";
import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { createMemories } from "../agent/memories.js";
import { PgSessionStore } from "../agent/session-store-pg.js";
import { useAccounts } from "../auth/current-account.js";
import { registerErrorHandler } from "../error-handler.js";
import { createHomesService } from "../homes/view.js";
import { emptyGraphs, testConfig } from "../test-support/fixtures.js";
import { registerAgentDirectRoute } from "./agent-direct.js";
import { registerAgentHomesRoute } from "./agent-homes.js";
import { registerTasteRoute } from "./taste.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const { jobs } = vi.hoisted(() => ({ jobs: [] as { name: string; payload: object }[] }));
vi.mock("@tokyo/shared/server", async (original) => ({
  ...(await original<object>()),
  enqueue: (_db: unknown, { name }: JobSpec, payload: Versioned) => {
    jobs.push({ name, payload });
    return Promise.resolve();
  },
}));

const areas = Array.from({ length: 5 }, (_, i) => ({
  locality_id: `syn-${String(i)}`,
  name_en: `Synthetic ${String(i)}`,
  name_ja: `合成${String(i)}`,
  ward_code: "99901",
  ward_name_en: "Synthetic ward",
  ward_name_ja: "合成区",
  lat: 35.6,
  lon: 139.6 + i / 100,
  rent_per_sqm_yen: 2500,
  management_fee_yen: 4000,
  land_price_used_fallback: false,
  access_confidence: "low",
})) as unknown as AreaFeatures[];
const params = { rentElasticity: 0.356, layoutAreaSqm: { "1R": 21, "1K": 24, "1DK": 30 } };

const HOUSES = 24;
const SIZE = 768;
// Only the first two numbers of a photo mean anything here: how modern it is, and how wooden.
const axis = (k: number, length = 1): number[] =>
  Array.from({ length: SIZE }, (_, i) => (i === k ? length : 0));
const bytes = (values: readonly number[]): Buffer => Buffer.from(Float32Array.from(values).buffer);
const lookOf = (h: number): [number, number] => [
  1.6 * Math.sin(h * 2.4) * (0.6 + h / HOUSES),
  1.6 * Math.cos(h * 2.4) * (0.6 + h / HOUSES),
];

interface Judged {
  id: string;
  type: string;
  word?: string;
  space?: string;
  chosen?: { photo: string; z: number[]; words: number[] }[];
  rejected?: { photo: string; z: number[]; words: number[] }[];
}
interface Answer {
  view: AgentStateView;
}

const jpeg = (width: number, height: number, padding = 0): string => {
  const size = Buffer.from("ffc0000b080000000001011100", "hex");
  size.writeUInt16BE(height, 5);
  size.writeUInt16BE(width, 7);
  return Buffer.concat([
    Buffer.from("ffd8", "hex"),
    size,
    Buffer.from("ffda0002", "hex"),
    Buffer.alloc(padding, 1),
    Buffer.from("ffd9", "hex"),
  ]).toString("base64");
};

describe.skipIf(!isLocal)("taste against the local database", () => {
  const pool = new Pool({ connectionString: url, max: 4 });
  const tag = randomUUID().slice(0, 8);
  const space = `test-${tag}`;
  const [shown, hidden] = [`shown-${tag}`, `hidden-${tag}`];
  const [ann, bob] = [randomUUID(), randomUUID()];
  let activeBefore: string[] = [];
  const photoOf: Record<string, string> = {};
  const houseOf: Record<string, string> = {};
  const sessions = new PgSessionStore(
    pool,
    createEngine,
    { areas, params },
    { makeSeed: () => 11 },
  );
  let app: FastifyInstance;
  const begun: string[] = [];

  const begin = async (who: string | null = null): Promise<string> => {
    const session = await sessions.create(who);
    begun.push(session.id);
    session.engine.setMode("homes");
    session.engine.setProfile(
      {
        anchors: [],
        budget: { value: 90_000, firm: true },
        home: { types: ["share_house"], stayMonths: 24 },
      } as unknown as Parameters<typeof session.engine.setProfile>[0],
      {},
    );
    // Something about where to live, or that is asked first.
    session.engine.observe({
      type: "direction",
      feature: "station_walk",
      sign: 1,
      strength: "normal",
    });
    await sessions.save(session);
    return session.id;
  };
  const call = (method: "GET" | "POST" | "DELETE", path: string, who?: string, payload?: object) =>
    app.inject({
      method,
      url: path,
      ...(who && { headers: { cookie: `who=${who}`, origin: "http://web.invalid" } }),
      ...(payload && { payload }),
    });
  const answer = (id: string, payload: object, who?: string) =>
    call("POST", `/v1/agent/session/${id}/homes/evidence`, who, payload);
  const viewAfter = async (id: string, payload: object): Promise<AgentStateView> => {
    const done = await answer(id, payload);
    expect(done.statusCode, done.body).toBe(200);
    return done.json<Answer>().view;
  };
  const logOf = async (id: string): Promise<Judged[]> =>
    ((await sessions.get(id))!.engine.snapshot().evidence as unknown as Judged[]).filter(
      ({ type }) => type === "pick_style" || type === "style_word",
    );
  const orderOf = (view: AgentStateView): string[] => view.homes!.rows.map((row) => row.houseId);

  beforeAll(async () => {
    const { rows: active } = await pool.query<{ id: string }>(
      "UPDATE public.taste_spaces SET active = false WHERE active RETURNING space_id AS id",
    );
    activeBefore = active.map(({ id }) => id);
    await pool.query(
      `INSERT INTO public.taste_spaces
         (space_id, embedding_model, dims, projection, room_means, house_cov, words, grid, active)
       VALUES ($1, 'test', 2, '', $2, $3::real[], $4, '{}', true)`,
      [
        space,
        JSON.stringify({ any: axis(0, 0) }),
        [1, 0, 1, 0, 1, 0, 1, 0, 1],
        JSON.stringify({ modern: axis(0) }),
      ],
    );
    await pool.query(
      `INSERT INTO public.listing_sources
         (source_id, name, url, kind, door, permission, photo_display, enabled, terms_checked_at)
       VALUES ($1, 'Shown', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', 'full', true, now()),
         ($2, 'Hidden', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', 'owner', true, now())`,
      [shown, hidden],
    );
    for (let h = 0; h <= HOUSES; h++) {
      const [z, words] = [lookOf(h), [lookOf(h)[0]]];
      const { rows } = await pool.query<{ house: string; photo: string }>(
        `WITH house AS (
           INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type,
             access, locality_id, style, style_space, style_photos, word_scores)
           VALUES ($1, $2, 'Test', $2, 'https://homes.invalid/' || $2, 'share_house',
             '[{"stationGroupId":"test","walkMinutes":5,"stated":true}]', NULL, $3::real[], $4, 1,
             $5::real[]) RETURNING house_id),
         room AS (
           INSERT INTO public.rooms (house_id, source_key, room_type, rent_yen, fees, unknown_fees,
             status, first_seen_at, last_seen_at)
           SELECT house_id, '1', 'private', $6::int, $7, 9, 'open', now(), now() FROM house),
         photo AS (
           INSERT INTO public.house_photos (house_id, url, room_type, style, style_space, embedding,
             embedding_model)
           SELECT house_id, 'https://homes.invalid/' || $2 || '.jpg', 'lounge', $3::real[], $4, $8,
             'test' FROM house RETURNING photo_id)
         SELECT house_id::text AS house, photo_id::text AS photo FROM house, photo`,
        [
          h === HOUSES ? hidden : shown,
          `house-${String(h)}`,
          z,
          space,
          words,
          // The one that cannot be shown costs too much to come up in a question.
          h === HOUSES ? 85_000 : 60_000 + 100 * h,
          JSON.stringify(UNKNOWN_FEES),
          bytes([...z, ...axis(0, 0).slice(2)]),
        ],
      );
      houseOf[String(h)] = rows[0]!.house;
      photoOf[String(h)] = rows[0]!.photo;
    }
    for (const id of [ann, bob]) {
      await pool.query(
        "INSERT INTO auth.users (id, name, email) VALUES ($1::uuid, 'Test', $1::text || '@example.com')",
        [id],
      );
    }

    const homes = createHomesService({
      pool,
      graphs: emptyGraphs(),
      areas: () => Promise.resolve(areas),
      config: { HOMES_SAMPLE: false, CARD_PHOTOS: "preview", TASTE_ENABLED: true },
      refreshMs: 0,
    });
    const runtime = {
      features: { areas, params, areaIndex: new Map() },
      sessions,
      homes,
      memories: createMemories(pool),
    } as unknown as AgentRuntime;
    const getRuntime = () => Promise.resolve(runtime);
    app = Fastify();
    await app.register(rateLimit, { max: 1000, timeWindow: "1 minute" });
    registerErrorHandler(app);
    useAccounts(app, {
      webOrigin: "http://web.invalid",
      cookieName: "who",
      accountFor: (cookie) => {
        const id = cookie.replace("who=", "");
        return Promise.resolve({ id, email: `${id}@example.com`, name: "Test" });
      },
    });
    await app.register((instance, _opts, done) => {
      const config = testConfig({ ACCOUNTS_ENABLED: true });
      registerAgentDirectRoute(instance, { getRuntime, pool, limits: config });
      registerAgentHomesRoute(instance, { getRuntime, pool, config });
      registerTasteRoute(instance, { getRuntime, pool, config });
      done();
    });
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1::uuid[])", [begun]);
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [[ann, bob]]);
    await pool.query("DELETE FROM public.houses WHERE source_id = ANY($1)", [[shown, hidden]]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = ANY($1)", [
      [shown, hidden],
    ]);
    await pool.query("DELETE FROM public.taste_spaces WHERE space_id = $1", [space]);
    await pool.query("UPDATE public.taste_spaces SET active = true WHERE space_id = ANY($1)", [
      activeBefore,
    ]);
    await pool.end();
  });

  it("takes a photo pick by id, never by numbers, and refuses one that can't be shown", async () => {
    const id = await begin();
    const grid = async () =>
      (await call("GET", `/v1/agent/session/${id}/homes/style`)).json<{
        pictures: StylePicture[];
      }>().pictures;
    const pictures = await grid();
    expect(pictures).toHaveLength(12);
    expect(await grid()).toEqual(pictures);
    const [first, ...rest] = pictures.map((picture) => picture.id);
    const pick = { kind: "style", chosen: [first], over: rest };
    await viewAfter(id, pick);
    const [item] = await logOf(id);
    const h = Object.keys(photoOf).find((key) => `photo:${photoOf[key]!}` === first)!;
    expect(item).toMatchObject({ type: "pick_style", space });
    expect(item!.chosen![0]!.z[0]).toBeCloseTo(lookOf(Number(h))[0], 5);
    expect(item!.chosen![0]!.words[0]).toBeCloseTo(lookOf(Number(h))[0], 5);
    expect(item!.rejected!.map(({ photo }) => photo)).toEqual(rest);

    const refused = [
      { ...pick, z: [9, 9] },
      { ...pick, chosen: [{ photo: first, z: [9, 9], words: [9] }] },
      { ...pick, over: [first] },
    ];
    for (const body of refused) expect((await answer(id, body)).statusCode).toBe(400);
    const gone = [
      "photo:999999999999",
      "ref:nothing",
      "home:999999999999",
      `photo:${photoOf[String(HOUSES)]!}`,
      `home:${houseOf[String(HOUSES)]!}`,
    ];
    for (const other of gone) {
      const reply = await answer(id, { ...pick, over: [other] });
      expect(reply.statusCode, `${other} ${reply.body}`).toBe(404);
      expect(reply.json()).toMatchObject({ error: { code: "PICTURE_NOT_FOUND" } });
    }
    expect(await logOf(id)).toHaveLength(1);
  });

  it("does not ask about two homes' photos again once they were compared", async () => {
    const id = await begin();
    let view = await viewAfter(id, { kind: "word", word: "modern", sign: 1 });
    const question = (): HomeQuestion | null => view.homes!.recommendation.nextQuestion;
    const asked: string[] = [];
    for (let q = question(); q && asked.length < 3; q = question()) {
      if (q.kind === "home_pair") {
        view = await viewAfter(id, { kind: "choose", houseId: q.a, over: [q.b] });
        continue;
      }
      if (q.kind !== "style_pair") break;
      const { a, b } = view.homes!.stylePair!;
      expect([a.id, b.id]).toEqual([`home:${q.a.houseId!}`, `home:${q.b.houseId!}`]);
      asked.push([a.id, b.id].sort().join());
      const session = (await sessions.get(id))!;
      const known = new Map<string, HomeVector["look"]>();
      const { ranking } = await createHomesService({
        pool,
        graphs: emptyGraphs(),
        areas: () => Promise.resolve(areas),
        config: { HOMES_SAMPLE: false, CARD_PHOTOS: "preview", TASTE_ENABLED: true },
      }).open(session);
      for (const one of [a, b]) known.set(one.id, ranking.vector(one.id.slice(5)).look);
      view = await viewAfter(id, { kind: "style", chosen: [b.id], over: [a.id] });
      const item = (await logOf(id)).reverse().find((e) => e.chosen?.[0]?.photo === b.id)!;
      expect(item.chosen![0]!.z).toEqual(known.get(b.id)!.z);
      expect(item.rejected![0]!.z).toEqual(known.get(a.id)!.z);
    }
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("gives the same order once a removed chip is put back", async () => {
    const id = await begin();
    const plain = orderOf(await viewAfter(id, { kind: "word", word: "retro", sign: 1 }));
    const word = (sign: number) => viewAfter(id, { kind: "word", word: "modern", sign });
    const wanted = await word(1);
    expect(wanted.homes!.recommendation.taste.stated).toContainEqual({ word: "modern", sign: 1 });
    expect(orderOf(wanted)).not.toEqual(plain);
    expect(orderOf(await word(0))).toEqual(plain);
    expect(orderOf(await word(1))).toEqual(orderOf(wanted));
    expect(orderOf(await word(-1))).not.toEqual(orderOf(wanted));
    expect(orderOf(await word(1))).toEqual(orderOf(wanted));
    expect((await logOf(id)).filter((item) => item.word === "modern")).toHaveLength(1);
    await word(0);
    expect((await answer(id, { kind: "word", word: "modern", sign: 0 })).statusCode).toBe(404);
  });

  it("keeps a picture for its owner alone, and refuses what is too big or no picture", async () => {
    const mine = await begin(ann);
    const post = (image: string, sessionId = mine, who: string | undefined = ann) =>
      call("POST", "/v1/taste/uploads", who, { sessionId, image });
    const stored = async (): Promise<number> =>
      (
        await pool.query("SELECT 1 FROM public.taste_uploads WHERE account_id = ANY($1::uuid[])", [
          [ann, bob],
        ])
      ).rows.length;
    const svg = Buffer.from("<svg xmlns='x'/>").toString("base64");
    for (const bad of [svg, jpeg(513, 100), jpeg(100, 100, 80 * 1024)]) {
      const reply = await post(bad);
      expect(reply.statusCode).toBe(400);
      expect(reply.json()).toMatchObject({ error: { code: "UNREADABLE_PICTURE" } });
    }
    expect((await post(jpeg(100, 100), mine, bob)).statusCode).toBe(404);
    expect(await stored()).toBe(0);

    const { uploadId, state } = (await post(jpeg(512, 384))).json<{
      uploadId: string;
      state: string;
    }>();
    expect(state).toBe("pending");
    expect(jobs).toEqual([{ name: "embed_upload", payload: { v: 1, uploadId, sessionId: mine } }]);
    const path = `/v1/taste/uploads/${uploadId}`;
    for (const method of ["GET", "DELETE"] as const) {
      expect((await call(method, path, bob)).statusCode).toBe(404);
      expect((await call(method, path)).statusCode).toBe(401);
    }
    const his = await begin(bob);
    const used = await answer(
      his,
      { kind: "style", chosen: [`photo:${uploadId}`], over: [`photo:${photoOf["0"]!}`] },
      bob,
    );
    expect(used.statusCode).toBe(404);

    // What it taught goes when it goes.
    const session = (await sessions.get(mine))!;
    const { uploadPick } = await import("@tokyo/shared/server");
    session.engine.observe(uploadPick(uploadId, { space, z: [1, 0], words: [1] }));
    await sessions.save(session);
    await createMemories(pool).keep(ann, session);
    const later = (await call("POST", "/v1/agent/session", ann, {})).json<{ sessionId: string }>();
    begun.push(later.sessionId);
    expect(await logOf(later.sessionId)).toHaveLength(1);
    expect((await call("DELETE", path, ann)).statusCode).toBe(204);
    expect((await call("GET", path, ann)).statusCode).toBe(404);
    expect([await logOf(mine), await logOf(later.sessionId)]).toEqual([[], []]);
    expect(JSON.stringify(await createMemories(pool).list(ann))).not.toContain(uploadId);

    // Nobody's conversation: only the numbers stay, and only when a room can be seen.
    const open = await begin();
    const looks = vi.fn(() => {
      const isRoom = looks.mock.calls.length > 1;
      const reading = {
        style: isRoom ? [1, 0] : null,
        wordScores: isRoom ? [1] : null,
        stylePhotos: Number(isRoom),
        condition: null,
        conditionSd: null,
        looks: [],
      };
      return Promise.resolve(new Response(JSON.stringify({ reading })));
    });
    vi.stubGlobal("fetch", looks);
    try {
      expect((await post(jpeg(100, 100), open, "")).json()).toMatchObject({
        error: { code: "NOT_A_ROOM" },
      });
      expect(await logOf(open)).toEqual([]);
      const read = await post(jpeg(100, 100), open, "");
      expect(read.json()).toMatchObject({ uploadId: null, state: "ready" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await logOf(open)).toMatchObject([{ type: "pick_style", chosen: [{ z: [1, 0] }] }]);
    expect(await stored()).toBe(0);
  });
});
