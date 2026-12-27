import type { ReadRoom } from "@tokyo/shared";
import { saveRead, takeDown } from "@tokyo/shared/server";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { addHomes } from "./member-homes.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name or ALLOW_DESTRUCTIVE_TESTS=1.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const room = (label: string, address: string): ReadRoom => ({
  label,
  layout: "1K",
  sizeSqm: 20,
  tatami: null,
  rentYen: 70000,
  fees: null,
  statedTotalYen: null,
  status: "open",
  availableFrom: null,
  stops: null,
  address: null,
  url: address,
  facts: null,
  bedroomsTatami: null,
  planUrl: null,
  previewUrl: null,
  photos: null,
  advertiser: null,
  updatedOn: null,
});

describe.skipIf(!isLocal)("a home taken down on request", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const source = `block-${randomUUID().slice(0, 8)}`;
  const host = `${source}.invalid`;
  const house = `https://${host}/house/1`;
  const session = randomUUID();

  afterAll(async () => {
    await pool.query("DELETE FROM public.blocked_homes WHERE strpos(address, $1) > 0", [host]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [source]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [source]);
    await pool.query("DELETE FROM public.agent_sessions WHERE id = $1", [session]);
    await pool.end();
  });

  it("does not come back through the crawl's writer or the handed-over one", async () => {
    await pool.query(
      `INSERT INTO public.listing_sources
         (source_id, name, url, kind, door, permission, enabled, terms_checked_at)
       VALUES ($1, 'Real', $2, 'owner', 'stored', 'terms_allow', true, now())`,
      [source, `https://${host}`],
    );
    await pool.query(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version)
       VALUES ($1, '{}', '{}', '[]', 1)`,
      [session],
    );
    const rooms = [room("101", `${house}/room/101`), room("102", `${house}/room/102`)];
    const card = {
      name: "Test House",
      homeKind: "share_house" as const,
      rentFromYen: null,
      rentToYen: null,
      stops: [],
      facts: {},
      url: house,
    };
    const crawl = (found: ReadRoom[]) =>
      saveRead(pool, {
        sourceId: source,
        url: house,
        read: { rooms: found, houses: [card], statedFree: null, rejected: [] },
        now: new Date(),
        page: "home",
      });
    const handOver = () =>
      addHomes(pool, session, {
        via: "extension",
        sourceUrl: house,
        seenAt: new Date().toISOString(),
        rooms,
      });
    await crawl(rooms);
    await handOver();

    const one = await takeDown(pool, {
      address: `${house}/room/101`,
      reason: "asked",
      askedBy: "the operator",
    });
    expect(one).toMatchObject({ houses: 0, rooms: 1, handedOver: 1 });
    expect((await crawl(rooms)).roomIds).toHaveLength(1);
    expect((await handOver()).added).toHaveLength(1);

    await takeDown(pool, { address: house, reason: "asked", askedBy: "the operator" });
    expect(await crawl(rooms)).toMatchObject({ houseIds: [], roomIds: [] });
    // Also from a list that names a room's page and not the house's.
    const listed = await saveRead(pool, {
      sourceId: source,
      url: `https://${host}/list`,
      read: { rooms: rooms.slice(1), houses: [], statedFree: null, rejected: [] },
      now: new Date(),
      page: "list",
    });
    expect(listed.houseIds).toEqual([]);
    expect((await handOver()).added).toEqual([]);
    const stored = await pool.query("SELECT 1 FROM public.houses WHERE source_id = $1", [source]);
    expect(stored.rowCount).toBe(0);
  });
});
