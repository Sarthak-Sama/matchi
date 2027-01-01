import { createEngine, UNKNOWN_FEES, type AreaFeatures } from "@tokyo/shared";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { newSession, type AgentSession } from "../agent/session.js";
import type { DbPool } from "../db.js";
import { emptyGraphs } from "../test-support/fixtures.js";
import { InventoryStore } from "./inventory-store.js";
import { addHomes } from "./member-homes.js";
import { homeUpdates } from "./updates.js";
import { createHomesService } from "./view.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name or ALLOW_DESTRUCTIVE_TESTS=1.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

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
const params = {
  rentElasticity: 0.356,
  layoutAreaSqm: {
    "1R": 21,
    "1K": 24,
    "1DK": 30,
    "1LDK": 38,
    "2K_2DK": 43,
    "2LDK": 55,
    "3LDK": 70,
  },
};

describe.skipIf(!isLocal)("stored homes against the local database", () => {
  const pool = new Pool({ connectionString: url, max: 4 });
  const tag = randomUUID().slice(0, 8);
  const [real, daily, sample] = [`real-${tag}`, `daily-${tag}`, `sample-${tag}`];
  const sessions = [randomUUID(), randomUUID()] as const;

  async function addHouse(sourceId: string, expiresInMs: number | null = null): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type, access,
         expires_at)
       VALUES ($1, $2, 'Test', 'テスト', 'https://homes.invalid/', 'share_house',
         '[{"stationGroupId":"test","walkMinutes":5,"stated":true}]',
         now() + $3::float8 * interval '1 ms') RETURNING house_id::text AS id`,
      [sourceId, randomUUID(), expiresInMs],
    );
    const { id } = rows[0]!;
    await pool.query(
      `INSERT INTO public.rooms (house_id, source_key, room_type, rent_yen, fees, unknown_fees,
         status, first_seen_at, last_seen_at)
       VALUES ($1, '1', 'private', 60000, $2, 9, 'open', now(), now())`,
      [id, JSON.stringify(UNKNOWN_FEES)],
    );
    return id;
  }

  const service = (isSample = false) =>
    createHomesService({
      pool,
      graphs: emptyGraphs(),
      areas: () => Promise.resolve(areas),
      config: { HOMES_SAMPLE: isSample, CARD_PHOTOS: "off", TASTE_ENABLED: true },
      refreshMs: 0,
    });
  const session = (id: string) => newSession(createEngine, { areas, params }, 1, id);

  beforeAll(async () => {
    await pool.query(
      `INSERT INTO public.listing_sources
         (source_id, name, url, kind, door, permission, keep_hours, enabled, terms_checked_at)
       VALUES ($1, 'Real', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', NULL, true, now()),
         ($2, 'Daily', 'https://homes.invalid', 'agent', 'live', 'no_ban_found', 24, true, now()),
         ($3, 'Sample', 'https://homes.invalid', 'sample', 'stored', 'sample', NULL, true, NULL)`,
      [real, daily, sample],
    );
    for (const id of sessions) {
      await pool.query(
        `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version)
         VALUES ($1, '{}', '{}', '[]', 1)`,
        [id],
      );
    }
  });

  afterAll(async () => {
    const sources = [real, daily, sample];
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1::uuid[])", [sessions]);
    await pool.query("DELETE FROM public.houses WHERE source_id = ANY($1)", [sources]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = ANY($1)", [sources]);
    await pool.end();
  });

  it("shows a handed-over home to the conversation that has it and to no other", async () => {
    const { added } = await addHomes(pool, sessions[0], {
      via: "paste",
      sourceUrl: "https://listing.invalid/1",
      seenAt: new Date().toISOString(),
      rooms: [{ label: "201", layout: "1K", sizeSqm: 25, rentYen: 80_000 }],
    });
    const id = added[0]!;
    const homes = service();
    const mine = await homes.open(session(sessions[0]));
    const theirs = await homes.open(session(sessions[1]));

    expect((await mine.detail(id))?.ranked?.houseId).toBe(id);
    expect((await mine.view()).cards[id]?.confirmed.how).toBe("you_opened");
    expect(await theirs.detail(id)).toBeNull();
    expect(await theirs.cards([id])).toEqual({});
    expect(theirs.ranking.whyNot(id).kind).toBe("unknown_home");
    expect(JSON.stringify(await theirs.view())).not.toContain(id);
  });

  it("never reminds the model of homes that closed or no longer answer what was asked", async () => {
    const id = sessions[1];
    const [first, second] = [await addHouse(real), await addHouse(real)];
    const homes = service();
    let shown: AgentSession["shown"];
    // A new engine each time, as on another instance: only the saved list comes along.
    const idsShown = async (budgetYen?: number): Promise<string[]> => {
      const talk: AgentSession = { ...session(id), ...(shown ? { shown } : {}) };
      const { profile } = talk.engine.snapshot();
      const budget = { value: budgetYen!, firm: true };
      if (budgetYen) talk.engine.setProfile({ ...profile, budget }, {});
      const ids = (await homes.shown(talk)).map((home) => home.houseId);
      ({ shown } = talk);
      return ids;
    };
    expect(await idsShown()).toEqual(expect.arrayContaining([first, second]));
    const saved = shown;
    await idsShown();
    expect(shown).toBe(saved);

    await pool.query(
      "UPDATE public.rooms SET status = 'closed', updated_at = now() WHERE house_id = $1",
      [first],
    );
    const left = await idsShown();
    expect(left).toContain(second);
    expect(left).not.toContain(first);

    const { added } = await addHomes(pool, id, {
      via: "paste",
      sourceUrl: "https://listing.invalid/9",
      seenAt: new Date().toISOString(),
      rooms: [{ label: "209", layout: "1K", sizeSqm: 25, rentYen: 60_000 }],
    });
    expect(await idsShown()).toContain(added[0]);
    expect(await idsShown(20_000)).toEqual([]);
  });

  it("tells a page about its own homes and no other conversation's", async () => {
    const { added } = await addHomes(pool, sessions[0], {
      via: "paste",
      sourceUrl: "https://listing.invalid/2",
      seenAt: new Date().toISOString(),
      rooms: [{ label: "202", layout: "1K", sizeSqm: 25, rentYen: 81_000 }],
    });
    const mine = added[0]!;
    const closed = await addHouse(real);
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE public.rooms SET status = 'closed', updated_at = now() WHERE house_id = $1
       RETURNING room_id::text AS id`,
      [closed],
    );
    const homes = service();
    const asked = {
      cursor: new Date(Date.now() - 60_000).toISOString(),
      since: new Date(Date.now() - 60_000).toISOString(),
      shown: [
        { houseId: mine, roomId: mine },
        { houseId: closed, roomId: rows[0]!.id },
      ],
      total: 0,
    };
    const updatesFor = (id: string) => homeUpdates(pool, () => homes.open(session(id)), asked);

    const [forMe, forThem] = [await updatesFor(sessions[0]), await updatesFor(sessions[1])];
    expect(forMe?.cards.map((card) => card.houseId).sort()).toEqual([closed, mine].sort());
    expect(forThem?.cards.map((card) => [card.houseId, card.status])).toEqual([
      [closed, "just_closed"],
    ]);
    expect(JSON.stringify(forThem)).not.toContain(mine);
  });

  it("drops homes that closed, vanished or belong to a source that was switched off", async () => {
    const [closed, vanished, off, staying] = [
      await addHouse(real),
      await addHouse(real),
      await addHouse(daily),
      await addHouse(real),
    ];
    const homes = service();
    const one = session(sessions[1]);
    const before = await homes.open(one);
    for (const id of [closed, vanished, off, staying]) {
      expect((await before.detail(id))?.ranked?.houseId).toBe(id);
    }

    await pool.query(
      "UPDATE public.rooms SET status = 'closed', updated_at = now() WHERE house_id = $1",
      [closed],
    );
    await pool.query("DELETE FROM public.houses WHERE house_id = $1", [vanished]);
    await pool.query("UPDATE public.listing_sources SET enabled = false WHERE source_id = $1", [
      daily,
    ]);
    const after = await homes.open(one);
    await pool.query("UPDATE public.listing_sources SET enabled = true WHERE source_id = $1", [
      daily,
    ]);

    expect(after.ranking.whyNot(closed)).toMatchObject({ kind: "excluded", why: "closed" });
    expect(after.ranking.whyNot(vanished).kind).toBe("unknown_home");
    expect(after.ranking.whyNot(off).kind).toBe("unknown_home");
    expect((await after.detail(staying))?.ranked?.houseId).toBe(staying);
  });

  it("drops an expired home even while the database cannot be reached", async () => {
    const id = await addHouse(daily, 1_500);
    let isDown = false;
    const flaky: DbPool = {
      query: (text, values) =>
        isDown ? Promise.reject(new Error("down")) : pool.query(text, values),
    };
    const store = new InventoryStore(flaky, { sample: false, refreshMs: 0 });
    expect((await store.current(areas)).catalog.houseIndex.has(id)).toBe(true);
    isDown = true;
    const kept = await store.current(areas);
    expect(kept.catalog.houseIndex.has(id)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    expect((await store.current(areas)).catalog.houseIndex.has(id)).toBe(false);
  });

  it("never mixes invented homes with real ones", async () => {
    const [realId, sampleId] = [await addHouse(real), await addHouse(sample)];
    const live = await service().open(session(sessions[1]));
    const invented = await service(true).open(session(sessions[1]));

    expect(Object.keys(await live.cards([realId, sampleId]))).toEqual([realId]);
    const cards = await invented.cards([realId, sampleId]);
    expect(Object.keys(cards)).toEqual([sampleId]);
    expect(cards[sampleId]?.sample).toBe(true);
  });
});
