// A crawl that closes rooms it merely failed to read would empty the stored homes, and nothing else
// would notice.
import { randomUUID } from "node:crypto";
import { UNKNOWN_FEES } from "@tokyo/shared";
import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { judgeCrawl } from "./read-health.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const SITE = "https://homes.invalid";
const HOMES = ["a", "b", "c"];
const ROOMS_A_HOME = 5;
const startedAt = new Date(Date.now() - 60_000);

describe.skipIf(!isLocal)("closing rooms after a crawl", () => {
  const pool = new Pool({ connectionString: url, max: 2 });
  const sources: string[] = [];
  let sourceId = "";

  beforeEach(async () => {
    sourceId = `crawl-${randomUUID().slice(0, 8)}`;
    sources.push(sourceId);
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Crawl', $2, 'owner', 'stored', 'terms_allow', true)`,
      [sourceId, SITE],
    );
    await pool.query(
      `WITH homes AS (
         INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
         SELECT $1, '/' || home, 'Test', 'テスト', $2 || '/' || home, 'share_house'
         FROM unnest($3::text[]) AS home RETURNING house_id)
       INSERT INTO public.rooms (house_id, source_key, room_type, rent_yen, fees, unknown_fees,
         status, first_seen_at, last_seen_at)
       SELECT house_id, n, 'private', 60000, $4, 9, 'open', now() - interval '2 days',
         now() - interval '1 day'
       FROM homes, generate_series(1, $5::int) AS n`,
      [sourceId, SITE, HOMES, JSON.stringify(UNKNOWN_FEES), ROOMS_A_HOME],
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM public.houses WHERE source_id = ANY($1)", [sources]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = ANY($1)", [sources]);
    await pool.end();
  });

  // The crawl opened this home's page and found its first rooms there.
  async function read(home: string, rooms: number, { failed = 0 } = {}): Promise<void> {
    await pool.query(
      `INSERT INTO public.source_pages
         (source_id, url, read_at, ok, rooms_found, rows_failed, shows_all)
       VALUES ($1, $2, now(), true, $3, $4, $4 = 0)`,
      [sourceId, `${SITE}/${home}`, rooms, failed],
    );
    await pool.query(
      `UPDATE public.rooms r SET last_seen_at = now() FROM public.houses h
       WHERE h.house_id = r.house_id AND h.source_id = $1 AND h.source_key = $2
         AND r.source_key::int <= $3`,
      [sourceId, `/${home}`, rooms],
    );
  }

  async function judge(): Promise<{ state: string; open: string }> {
    const { state } = await judgeCrawl(pool, {
      sourceId,
      startedAt: startedAt.toISOString(),
      homes: HOMES.map((home) => `${SITE}/${home}`),
      resting: [],
    });
    const { rows } = await pool.query<{ open: string }>(
      `SELECT string_agg(open::text, ' ' ORDER BY key) AS open FROM (
         SELECT h.source_key AS key, count(*) FILTER (WHERE r.status = 'open') AS open
         FROM public.rooms r JOIN public.houses h USING (house_id)
         WHERE h.source_id = $1 GROUP BY 1) AS homes`,
      [sourceId],
    );
    return { state, open: rows[0]!.open };
  }

  it("closes only what a whole, believable read no longer shows", async () => {
    await read("a", 5);
    await read("b", 3);
    // Unread: nothing closes, not even in the homes that were read.
    expect(await judge()).toEqual({ state: "unfinished", open: "5 5 5" });
    await read("c", 5);
    expect(await judge()).toEqual({ state: "healthy", open: "5 3 5" });
  });

  it("pauses and closes nothing when most rooms vanish", async () => {
    await read("a", 5);
    await read("b", 0);
    await read("c", 1);
    expect(await judge()).toEqual({ state: "paused", open: "5 5 5" });
    expect((await judge()).state).toBe("stopped");
  });

  it("pauses and closes nothing when too many rows fail the checks", async () => {
    await read("a", 5);
    await read("b", 4);
    await read("c", 4, { failed: 1 });
    expect(await judge()).toEqual({ state: "paused", open: "5 5 5" });
  });
});
