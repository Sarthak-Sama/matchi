// Tying two flats into one hides a home that someone could have had.
import { randomUUID } from "node:crypto";
import { UNKNOWN_FEES } from "@tokyo/shared";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { tieAllHomes } from "./dedupe.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

interface Flat {
  key: string;
  site: "a" | "b";
  label: string | null;
  floor: number;
  rentYen: number;
}

// One invented building. Its flats have one size and one layout.
const FLATS: Flat[] = [
  { key: "201 on a", site: "a", label: "201", floor: 2, rentYen: 100_000 },
  { key: "201 on b", site: "b", label: "201", floor: 2, rentYen: 100_000 },
  { key: "202 on a", site: "a", label: "202", floor: 2, rentYen: 100_000 },
  { key: "301 on a", site: "a", label: "301", floor: 3, rentYen: 104_000 },
  // Alike but for the rent, and no number to say which flat it is.
  { key: "third floor on b", site: "b", label: null, floor: 3, rentYen: 109_000 },
];

describe.skipIf(!isLocal)("adverts for flats of one building", () => {
  const pool = new Pool({ connectionString: url, max: 2 });
  const run = randomUUID().slice(0, 8);
  const siteId = (site: Flat["site"]): string => `twins-${run}-${site}`;
  const sites = [siteId("a"), siteId("b")];

  beforeAll(async () => {
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       SELECT id, id, 'https://homes.invalid', 'agent', 'stored', 'terms_allow', true
       FROM unnest($1::text[]) AS id`,
      [sites],
    );
    for (const { key, site, label, floor, rentYen } of FLATS) {
      await pool.query(
        `WITH home AS (
           INSERT INTO public.houses
             (source_id, source_key, operator, name_ja, url, home_type, year_built, access)
           VALUES ($1, $2, 'Test', '見本レジデンス', 'https://homes.invalid', 'apartment', 2015, $3)
           RETURNING house_id)
         INSERT INTO public.rooms (house_id, source_key, room_type, label, layout, size_sqm, floor,
           rent_yen, fees, unknown_fees, status, first_seen_at, last_seen_at)
         SELECT house_id, '1', 'unit', $4, '1K', 25.5, $5, $6, $7, 9, 'open', now(), now() FROM home`,
        [
          siteId(site),
          key,
          JSON.stringify([{ stationGroupId: `station-${run}`, walkMinutes: 5, stated: true }]),
          label,
          floor,
          rentYen,
          JSON.stringify(UNKNOWN_FEES),
        ],
      );
    }
  });

  afterAll(async () => {
    await pool.query("DELETE FROM public.houses WHERE source_id = ANY($1)", [sites]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = ANY($1)", [sites]);
    await pool.end();
  });

  it("ties two adverts for one flat and never two different flats", async () => {
    await tieAllHomes(pool);
    const { rows } = await pool.query<{ flats: string[] }>(
      `SELECT array_agg(h.source_key ORDER BY h.source_key) AS flats
       FROM public.rooms r JOIN public.houses h USING (house_id) WHERE h.source_id = ANY($1)
       GROUP BY coalesce(r.twin_of, r.room_id) ORDER BY 1`,
      [sites],
    );
    expect(rows.map((row) => row.flats)).toEqual([
      ["201 on a", "201 on b"],
      ["202 on a"],
      ["301 on a"],
      ["third floor on b"],
    ]);
  });
});
