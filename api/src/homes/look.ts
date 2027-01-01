// The live look a conversation's search needs. The worker does the reading; this only asks for it
// and says how far it got, so nothing is kept between two requests.
import { createHash } from "node:crypto";

import {
  SITES,
  type HomeSession,
  type HuntBrief,
  type LookSite,
  type LookView,
} from "@tokyo/shared";
import {
  checkRoomJob,
  CLOSER_LOOKS,
  enqueue,
  isWorkerRunning,
  liveLookJob,
  lookCloserJob,
  narrowSearchFor,
  proveHomeJob,
  stationBook,
  type Flat,
  type NarrowSearch,
} from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";
import type { MemberHome } from "./member-homes.js";

// A page asks again every 8 seconds at most, so three missed calls mean it was closed.
const WANTED_SECONDS = 25;
const STALE_CHECKS = 8;
// Few at a time, so little is left to do when the page closes.
const WAITING_PER_SITE = 3;
// Flats whose other adverts are looked up: the ones nearest the top, and those the person brought
// from a site Matchi may not open.
const TOP_FLATS = 5;
const BROUGHT_FLATS = 10;

// What the sites' filters need and nothing else: no names, points or words from the conversation.
export function searchOnly(brief: HuntBrief): HuntBrief {
  return {
    anchors: brief.anchors.flatMap(({ person, to, maxMinutes }) =>
      to.stationGroupId === undefined
        ? []
        : [{ person, to: { label: "station", stationGroupId: to.stationGroupId }, maxMinutes }],
    ),
    // Only stations: a place nobody could find is still in the person's own words.
    places: brief.places.filter((place) => place.nameJa !== undefined),
    party: brief.party,
    budgetYen: brief.budgetYen,
    kinds: brief.kinds,
    ...(brief.layouts ? { layouts: brief.layouts } : {}),
    stayMonths: null,
    moveInBy: null,
    wishes: brief.wishes.filter((wish) => wish.strength === "must"),
    style: [],
    wards: brief.wards,
  };
}

// The same for the same search, whoever asks and in whatever order the wards come.
export function lookIdOf(brief: HuntBrief): string {
  const search = searchOnly(brief);
  const parts = [
    search.anchors.map(({ to, maxMinutes }) => `${to.stationGroupId!} ${String(maxMinutes)}`),
    search.places.map(
      ({ name, maxWalk, withinKm }) => `${name} ${String(maxWalk)} ${String(withinKm)}`,
    ),
    search.wishes.map(({ fact, min, max }) => `${fact} ${String(min)} ${String(max)}`),
    [...search.kinds],
    [...(search.layouts ?? [])],
    [...search.wards],
  ].map((list) => list.sort());
  const { people, bedrooms, ownDoors } = search.party;
  const rest = [people, bedrooms ?? null, ownDoors ?? null, search.budgetYen];
  return createHash("sha256")
    .update(JSON.stringify([...parts, rest]))
    .digest("hex")
    .slice(0, 32);
}

interface LookRow {
  state: "waiting" | "reading" | "stopped" | "done";
  sites: LookSite[];
  closer: string[];
  checks: string[];
  proofs: string[];
}

const COLUMNS = "state, sites, closer::text[] AS closer, checks::text[] AS checks, proofs";

export async function readLook(db: DbPool, lookId: string): Promise<LookRow | null> {
  const [row] = await rowsOf<LookRow>(
    db,
    `SELECT ${COLUMNS} FROM public.live_looks WHERE look_id = $1`,
    [lookId],
  );
  return row ?? null;
}

// A finished look counts for a day, as its pages do. One the worker went silent on starts again.
const IS_OLD = "l.queued_at < now() - interval '24 hours'";
const IS_DUE = `(l.state = 'stopped' OR (l.state = 'done' AND ($3 OR ${IS_OLD}))
  OR (l.state IN ('waiting', 'reading') AND l.updated_at < now() - interval '2 minutes'))`;

async function askForLook(
  db: DbPool,
  lookId: string,
  brief: HuntBrief,
  readMore: boolean,
): Promise<LookRow> {
  const [row] = await rowsOf<LookRow & { isDue: boolean }>(
    db,
    `INSERT INTO public.live_looks AS l (look_id, brief, wanted_until)
     VALUES ($1, $2, now() + ${WANTED_SECONDS} * interval '1 second')
     ON CONFLICT (look_id) DO UPDATE SET
       wanted_until = excluded.wanted_until,
       state = CASE WHEN ${IS_DUE} THEN 'waiting' ELSE l.state END,
       sites = CASE WHEN ${IS_OLD} THEN '[]' ELSE l.sites END,
       closer = CASE WHEN ${IS_OLD} OR (l.state = 'done' AND $3) THEN '{}' ELSE l.closer END,
       checks = CASE WHEN ${IS_OLD} THEN '{}' ELSE l.checks END,
       proofs = CASE WHEN ${IS_OLD} THEN '{}' ELSE l.proofs END,
       queued_at = CASE WHEN ${IS_DUE} THEN now() ELSE l.queued_at END,
       updated_at = CASE WHEN ${IS_DUE} THEN now() ELSE l.updated_at END
     RETURNING ${COLUMNS}, queued_at = now() AS "isDue"`,
    [lookId, JSON.stringify(searchOnly(brief)), readMore],
  );
  if (row!.isDue) await enqueue(homeDb(db), liveLookJob, { v: 1, lookId });
  return row!;
}

const closerKey = (roomId: string): string => lookCloserJob.key({ v: 1, roomId });
const checkKey = (roomId: string): string => checkRoomJob.key({ v: 1, roomId });

async function stillToRun(db: DbPool, keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await rowsOf<{ key: string }>(
    db,
    `SELECT key FROM graphile_worker.jobs
     WHERE key = ANY($1::text[]) AND (locked_at IS NOT NULL OR attempts < max_attempts)`,
    [keys],
  );
  return new Set(rows.map((row) => row.key));
}

// Rooms whose page is about to be opened to see if they are still free.
export async function roomsBeingChecked(
  db: DbPool,
  roomIds: readonly string[],
): Promise<Set<string>> {
  if (roomIds.length === 0 || !(await isWorkerRunning(homeDb(db)))) return new Set();
  const waiting = await stillToRun(db, roomIds.map(checkKey));
  return new Set(roomIds.filter((id) => waiting.has(checkKey(id))));
}

interface Candidate {
  roomId: string;
  site: string;
  isLive: boolean;
  needsCloser: boolean;
  isStale: boolean;
}

const CANDIDATES_SQL = `
  SELECT r.room_id::text AS "roomId", s.source_id AS site, s.door = 'live' AS "isLive",
    (s.door = 'live' OR r.closer_at IS NULL)
      AND coalesce(greatest(r.closer_at, r.checked_at), '-infinity') < now() - interval '1 day'
      AS "needsCloser",
    s.door = 'stored' AND (r.reported_gone_at IS NOT NULL
      OR greatest(r.last_seen_at, r.checked_at)
        < now() - s.check_max_age_minutes * interval '1 minute') AS "isStale"
  FROM unnest($1::bigint[]) WITH ORDINALITY AS asked (room_id, place)
  JOIN public.rooms r USING (room_id) JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND s.door <> 'never' AND s.kind <> 'sample' AND r.status <> 'closed'
    AND (s.paused_until IS NULL OR s.paused_until < now())
  ORDER BY asked.place`;

const isStoredId = (id: string): boolean => /^\d+$/.test(id);

// The homes most likely to be picked, for their fees, pictures and whether they are still free.
async function sendHomes(
  db: DbPool,
  lookId: string,
  look: LookRow,
  ranking: HomeSession,
): Promise<number> {
  const { rows } = ranking.list({ sort: "best", only: [], from: 0, count: CLOSER_LOOKS });
  const rooms = rows.map((home) => home.roomId).filter(isStoredId);
  const [candidates, waiting] = await Promise.all([
    rowsOf<Candidate>(db, CANDIDATES_SQL, [rooms]),
    stillToRun(db, [...look.closer.map(closerKey), ...look.checks.map(checkKey)]),
  ]);
  const checks = candidates
    .filter(({ roomId, isStale }) => isStale && !look.checks.includes(roomId))
    .slice(0, Math.max(0, STALE_CHECKS - look.checks.length))
    .map((room) => room.roomId);

  const isDone = look.state === "done";
  const finished = new Set(look.sites.filter((line) => !line.reading).map((line) => line.site));
  const siteOf = new Map(candidates.map((room) => [room.roomId, room.site]));
  const load = new Map<string, number>();
  for (const roomId of look.closer) {
    const site = siteOf.get(roomId);
    if (site && waiting.has(closerKey(roomId))) load.set(site, (load.get(site) ?? 0) + 1);
  }
  const closer: string[] = [];
  let isMore = false;
  for (const { roomId, site, isLive, needsCloser } of candidates) {
    if (!needsCloser || look.closer.includes(roomId) || checks.includes(roomId)) continue;
    if (look.closer.length + closer.length >= CLOSER_LOOKS) break;
    // A site's lists come first: they may still bring a better home.
    if (isLive && !isDone && !finished.has(site)) continue;
    const sent = load.get(site) ?? 0;
    if (sent >= WAITING_PER_SITE) {
      isMore = true;
      continue;
    }
    load.set(site, sent + 1);
    closer.push(roomId);
  }
  if (closer.length + checks.length > 0) {
    await rowsOf(
      db,
      `UPDATE public.live_looks SET closer = closer || $2::bigint[], checks = checks || $3::bigint[]
       WHERE look_id = $1`,
      [lookId, closer, checks],
    );
    for (const roomId of closer) await enqueue(homeDb(db), lookCloserJob, { v: 1, roomId });
    for (const roomId of checks) await enqueue(homeDb(db), checkRoomJob, { v: 1, roomId });
  }
  return waiting.size + closer.length + checks.length + (isMore ? 1 : 0);
}

const FLATS_SQL = `
  SELECT h.address, ARRAY(
      SELECT a->>'stationGroupId' FROM jsonb_array_elements(h.access) WITH ORDINALITY AS x (a, i)
      ORDER BY i) AS "stationIds",
    r.size_sqm AS "sizeSqm", r.rent_yen AS "rentYen",
    (r.fees->'common'->>'yen')::int AS "commonYen", h.year_built AS "builtYear",
    h.source_id AS "sourceId"
  FROM unnest($1::bigint[]) WITH ORDINALITY AS asked (room_id, place)
  JOIN public.rooms r USING (room_id) JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE s.enabled AND s.door = 'live' AND h.home_type <> 'share_house' AND r.status <> 'closed'
  ORDER BY asked.place LIMIT ${TOP_FLATS}`;

function broughtFlat({ house, room, site, told }: MemberHome): Flat {
  const { common } = room.fees;
  return {
    address: told.address,
    stationIds: house.access.map((stop) => stop.stationGroupId),
    sizeSqm: room.sizeSqm,
    rentYen: room.rentYen,
    commonYen: common.state === "known" ? common.yen : null,
    builtYear: house.yearBuilt,
    sourceId: site,
  };
}

async function broughtFlats(db: DbPool, brought: readonly MemberHome[]): Promise<Flat[]> {
  const flats = brought.filter(
    ({ house, room }) => house.homeType !== "share_house" && room.status !== "closed",
  );
  if (flats.length === 0) return [];
  const open = await rowsOf<{ id: string }>(
    db,
    "SELECT source_id AS id FROM public.listing_sources WHERE enabled AND door <> 'never'",
  );
  const ids = new Set(open.map((row) => row.id));
  return flats
    .filter(({ site }) => site === null || !ids.has(site))
    .slice(0, BROUGHT_FLATS)
    .map(broughtFlat);
}

// Which list a flat came from, so one never uses up the other's share.
const TOP = "top";
const BROUGHT = "brought";

// Asks for the other adverts of the flats that matter. The person's own finds go first, as their
// site can't be asked; the top of the list waits until the lists are read and it stands still.
async function sendProofs(
  db: DbPool,
  lookId: string,
  look: LookRow,
  ranking: HomeSession,
  brought: readonly MemberHome[],
): Promise<number> {
  const book = await stationBook(homeDb(db));
  const { rows } = ranking.list({ sort: "best", only: [], from: 0, count: CLOSER_LOOKS });
  const rooms = rows.map((home) => home.roomId).filter(isStoredId);
  const top = look.state === "done" ? await rowsOf<Flat>(db, FLATS_SQL, [rooms]) : [];
  const sent = new Set(look.proofs.map((proof) => proof.slice(proof.indexOf(" ") + 1)));
  const chosen: { proof: string; search: NarrowSearch }[] = [];
  const choose = (from: string, flats: readonly Flat[], most: number): void => {
    let left = most - look.proofs.filter((proof) => proof.startsWith(`${from} `)).length;
    for (const flat of flats) {
      const search = narrowSearchFor(book, flat);
      if (!search || left <= 0) continue;
      const key = proveHomeJob.key(search);
      if (sent.has(key)) continue;
      sent.add(key);
      chosen.push({ proof: `${from} ${key}`, search });
      left--;
    }
  };
  choose(BROUGHT, await broughtFlats(db, brought), BROUGHT_FLATS);
  choose(TOP, top, TOP_FLATS);
  if (chosen.length > 0) {
    await rowsOf(
      db,
      "UPDATE public.live_looks SET proofs = proofs || $2::text[] WHERE look_id = $1",
      [lookId, chosen.map(({ proof }) => proof)],
    );
    for (const { search } of chosen) await enqueue(homeDb(db), proveHomeJob, search);
  }
  return (await stillToRun(db, [...sent])).size;
}

// One call from an open page. It also says the page is still open, which keeps the look going.
export async function look(
  db: DbPool,
  {
    brief,
    ranking,
    brought,
    readMore,
  }: {
    brief: HuntBrief;
    ranking: HomeSession;
    // What this person handed over.
    brought: readonly MemberHome[];
    readMore: boolean;
  },
): Promise<LookView> {
  const lookId = lookIdOf(brief);
  if (!(await isWorkerRunning(homeDb(db)))) {
    const sites = (await readLook(db, lookId))?.sites ?? [];
    return { state: "off", sites: sites.map((line) => ({ ...line, reading: false })), pending: 0 };
  }
  const row = await askForLook(db, lookId, brief, readMore);
  const pending =
    (await sendHomes(db, lookId, row, ranking)) +
    (await sendProofs(db, lookId, row, ranking, brought));
  // The next call starts a stopped look again.
  return { state: row.state === "stopped" ? "waiting" : row.state, sites: row.sites, pending };
}

// The open sites that would be read for these kinds of home, by name. Empty when nothing can read
// them, so the chat never promises a search that won't happen.
export async function sitesBeingRead(db: DbPool, brief: HuntBrief): Promise<string[]> {
  if (!(await isWorkerRunning(homeDb(db)))) return [];
  const rows = await rowsOf<{ id: string; name: string }>(
    db,
    `SELECT source_id AS id, name FROM public.listing_sources
     WHERE enabled AND door = 'live' AND kind <> 'sample'
       AND (paused_until IS NULL OR paused_until < now()) ORDER BY name`,
  );
  // Any ward does: which kinds of home a site has does not depend on it.
  const anywhere = { ...brief, wards: brief.wards.length > 0 ? brief.wards : ["13104"] };
  return rows
    .filter(({ id }) => {
      const site = SITES.find((one) => one.id === id);
      return site !== undefined && site.addresses(anywhere).length > 0;
    })
    .map((row) => row.name);
}
