// pnpm report:homes [--by-hand 20]
// What the stored homes look like today: how fresh, how many may be bait, how many adverts were tied
// together, how fast rooms open, how late alerts are, and what it cost. Reads only.
// --by-hand N also prints N flagged homes, N tied pairs and N pairs that were nearly tied, to judge
// by eye. They are other people's adverts: keep them out of the repository.
import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { withPool } from "../lib/db.js";

const REAL = `s.enabled AND s.kind <> 'sample' AND (h.expires_at IS NULL OR h.expires_at > now())`;

const SOURCES_SQL = `
  WITH room AS (
    SELECT s.source_id, s.kind, r.*
    FROM public.listing_sources s JOIN public.houses h USING (source_id)
    JOIN public.rooms r USING (house_id)
    WHERE ${REAL}
  ), opened AS (
    SELECT room.source_id, count(*) AS openings,
      extract(epoch FROM now() - min(c.at)) / 86400 AS days
    FROM public.room_changes c JOIN room USING (room_id)
    WHERE c.status = 'open' AND c.at > room.first_seen_at GROUP BY 1
  )
  SELECT source_id AS site, kind, count(*)::int AS rooms,
    count(*) FILTER (WHERE status = 'open')::int AS open,
    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM now() - last_seen_at))
      / 3600)::numeric, 1)::float8 AS "hours since seen",
    count(twin_of)::int AS "tied adverts",
    count(*) FILTER (WHERE bait_risk >= 0.5)::int AS "may be bait",
    count(*) FILTER (WHERE bait_risk IS NULL)::int AS unscored,
    round(avg(unknown_fees), 1)::float8 AS "fees unknown",
    round((max(opened.openings) * 7 / greatest(max(opened.days), 7))::numeric, 1)::float8
      AS "openings a week"
  FROM room LEFT JOIN opened USING (source_id) GROUP BY 1, 2 ORDER BY 1`;

const CHECKS_SQL = `
  SELECT h.source_id AS site, coalesce(r.bait_risk >= 0.5, false) AS "may be bait", c.method,
    count(*)::int AS checks, count(*) FILTER (WHERE c.result = 'open')::int AS "still open",
    count(*) FILTER (WHERE c.result = 'closed')::int AS gone
  FROM public.availability_checks c JOIN public.rooms r USING (room_id)
  JOIN public.houses h USING (house_id) JOIN public.listing_sources s USING (source_id)
  WHERE s.kind <> 'sample' GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;

const ALERTS_SQL = `
  SELECT channel, state, count(*)::int AS alerts,
    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM tried_at - opened_at))
      / 60)::numeric, 1)::float8 AS "minutes after opening"
  FROM public.notifications GROUP BY 1, 2 ORDER BY 1, 2`;

const COST_SQL = `
  SELECT kind, count(*)::int AS uses, sum(tokens)::int AS tokens,
    round(sum(yen), 2)::float8 AS yen
  FROM public.usage_ledger WHERE at > now() - interval '14 days' GROUP BY 1 ORDER BY 4 DESC`;

const FEES_SQL = `
  SELECT 'all' AS site, home_type AS kind, fee, n AS rooms, round(p_zero::numeric, 2)::float8 AS "often free",
    median_yen AS yen, round(median_rent_months::numeric, 2)::float8 AS "months of rent"
  FROM public.fee_priors WHERE n > 0
  UNION ALL
  SELECT source_id, home_type, fee, n, round(p_zero::numeric, 2)::float8, median_yen,
    round(median_rent_months::numeric, 2)::float8
  FROM public.source_fee_priors ORDER BY 2, 3, 1`;

const ADVERT = `
  WITH advert AS (
    SELECT r.room_id, r.twin_of, h.house_id, h.source_id AS site, h.name_ja AS name,
      h.address, h.year_built AS built, r.label, r.layout, r.size_sqm AS sqm, r.floor,
      r.rent_yen AS rent, r.fees->'common'->>'yen' AS common, r.bait_risk AS risk,
      current_date - r.advert_updated_on AS "days old", h.url,
      ARRAY(SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) a) AS stations
    FROM public.rooms r JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE ${REAL} AND r.status = 'open' AND h.home_type <> 'share_house'
  )`;
// The same few each time, so that two people judge the same ones.
const SHUFFLED = "ORDER BY md5(a.room_id::text)";
const PAIR = `to_jsonb(a) - 'stations' AS a, to_jsonb(b) - 'stations' AS b`;

const FLAGGED_SQL = `${ADVERT}
  SELECT to_jsonb(a) - 'stations' AS a FROM advert a WHERE risk >= 0.5 ${SHUFFLED} LIMIT $1`;
const TIED_SQL = `${ADVERT}
  SELECT ${PAIR} FROM advert a JOIN advert b ON b.room_id = a.twin_of ${SHUFFLED} LIMIT $1`;
// Alike in size, rent and station, and still kept apart.
const NEARLY_SQL = `${ADVERT}
  SELECT DISTINCT ON (md5(a.room_id::text)) ${PAIR} FROM advert a JOIN advert b ON round(a.sqm::numeric, 1) = round(b.sqm::numeric, 1)
    AND abs(a.rent - b.rent) <= 0.03 * a.rent AND a.room_id < b.room_id AND a.stations && b.stations
    AND coalesce(a.twin_of, a.room_id) <> coalesce(b.twin_of, b.room_id)
  ${SHUFFLED}, b.room_id LIMIT $1`;

type Advert = Record<string, string | number | null>;

const HIDDEN = new Set(["room_id", "twin_of", "house_id", "risk"]);
const line = (advert: Advert): string =>
  Object.entries(advert)
    .filter(([key, value]) => value !== null && value !== "" && !HIDDEN.has(key))
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");

async function printTable(pool: Pool, title: string, sql: string): Promise<void> {
  const { rows } = await pool.query(sql);
  console.log(`\n${title}`);
  if (rows.length === 0) console.log("  nothing yet");
  else console.table(rows);
}

async function printToJudge(pool: Pool, title: string, sql: string, count: number): Promise<void> {
  const { rows } = await pool.query<{ a: Advert; b?: Advert }>(sql, [count]);
  console.log(`\n${title}`);
  rows.forEach(({ a, b }, i) => {
    console.log(`${i + 1}. ${line(a)}`);
    if (b) console.log(`   ${line(b)}`);
  });
}

async function main(): Promise<void> {
  const byHand = parseFlagValue(process.argv, "--by-hand");
  const count = Number(byHand ?? 0);
  if (!Number.isInteger(count) || count < 0) throw new Error("--by-hand needs a number");
  await withPool(async (pool) => {
    await printTable(pool, "Homes by site", SOURCES_SQL);
    await printTable(pool, "Checks of single homes", CHECKS_SQL);
    await printTable(pool, "Alerts sent", ALERTS_SQL);
    await printTable(pool, "Cost of the last 14 days", COST_SQL);
    await printTable(pool, "Usual fees learned", FEES_SQL);
    if (count === 0) return;
    await printToJudge(pool, "May be bait", FLAGGED_SQL, count);
    await printToJudge(pool, "Tied as one room", TIED_SQL, count);
    await printToJudge(pool, "Nearly tied, kept apart", NEARLY_SQL, count);
  });
}

runIfMain(import.meta.url, main);
