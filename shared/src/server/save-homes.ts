import type { FactKey, FactValues } from "../contracts/facts.js";
import { FEE_KEYS, type Fees } from "../contracts/fees.js";
import type {
  Bedroom,
  RoomStatus,
  SourceDoor,
  SourceKind,
  StationAccess,
} from "../contracts/homes.js";
import type { ReadResult } from "../contracts/hunt.js";
import { feeSummary } from "../domain/stay-cost.js";
import { siteById } from "../homes/sites/index.js";
import { BLOCK_LOCK, loadBlocks } from "./blocked-homes.js";
import { draftHomes, type HouseDraft, type PageRead, type RoomDraft } from "./home-drafts.js";
import { enqueue, roomOpenedJob } from "./jobs.js";
import type { Db } from "./open-page.js";
import { countOperators } from "./operators.js";
import { resolveStops, stationBook, type StationBook } from "./stations.js";
import { tieTwins } from "./tie-twins.js";
import { inTransaction } from "./transaction.js";

export interface SaveInput {
  sourceId: string;
  url: string;
  read: ReadResult;
  now: Date;
  page?: PageRead["page"];
  home?: PageRead["home"];
}

export interface Saved {
  houseIds: string[];
  roomIds: string[];
  free: number;
  changed: number;
  closed: number;
}

interface StoredRoom {
  room_id: string;
  source_key: string;
  layout: string | null;
  size_sqm: number | null;
  floor: number | null;
  rent_yen: number | null;
  fees: Fees;
  status: RoomStatus;
  available_from: string | null;
  bedrooms: Bedroom[];
  facts: FactValues;
}

const HOUR_MS = 60 * 60 * 1000;
const FEE_MEMORY_MS = 30 * 24 * HOUR_MS;
const ASSUMED_WALK_MINUTES = 10;
const MAX_PHOTOS = 30;
// True on the day it was read, and not for long after.
const PASSING_FACTS: readonly FactKey[] = ["move_in_now", "free_rent"];
const PLAN = "floor_plan";

const lastingFacts = (facts: FactValues): FactValues =>
  Object.fromEntries(
    Object.entries(facts).filter(([key]) => !PASSING_FACTS.includes(key as FactKey)),
  );

// A list names few fees. What the home's own page said stays, unless the rent moved: deposits and
// key money are usually months of rent.
function mergeFees(room: RoomDraft, before: StoredRoom | undefined, now: Date): Fees {
  if (!before || before.rent_yen !== room.rentYen) return room.fees;
  const fees = { ...room.fees };
  for (const key of FEE_KEYS) {
    const old = before.fees[key];
    if (fees[key].state !== "unknown" || !old || old.state === "unknown") continue;
    if (now.getTime() - Date.parse(old.at) < FEE_MEMORY_MS) fees[key] = old;
  }
  return fees;
}

const tatamiOf = (bedrooms: readonly Bedroom[]): string =>
  bedrooms.map((bedroom) => bedroom.tatami).join();

// The same bedrooms keep what the floor plan already said about their doors.
function mergeBedrooms(room: RoomDraft, before: StoredRoom | undefined): Bedroom[] {
  if (!before || before.bedrooms.length === 0) return room.bedrooms;
  const says = room.bedrooms.length > 0 && tatamiOf(room.bedrooms) !== tatamiOf(before.bedrooms);
  return says ? room.bedrooms : before.bedrooms;
}

interface Merged {
  room: RoomDraft;
  changed: boolean;
  before: StoredRoom | undefined;
}

function mergeRoom(draft: RoomDraft, before: StoredRoom | undefined, now: Date): Merged {
  const silent = !draft.own && draft.status === "unknown" && before !== undefined;
  const status = silent ? before.status : draft.status;
  const keepsDate = !draft.own && before?.status === status;
  const room: RoomDraft = {
    ...draft,
    status,
    availableFrom: draft.availableFrom ?? (keepsDate ? before.available_from : null),
    layout: draft.layout ?? before?.layout ?? null,
    sizeSqm: draft.sizeSqm ?? before?.size_sqm ?? null,
    floor: draft.floor ?? before?.floor ?? null,
    fees: mergeFees(draft, before, now),
    bedrooms: mergeBedrooms(draft, before),
    facts: { ...lastingFacts(before?.facts ?? {}), ...draft.facts },
  };
  const changed = before?.status !== status || before.rent_yen !== draft.rentYen;
  return { room, changed, before };
}

const HOUSE_SQL = `
  INSERT INTO public.houses AS h
    (source_id, source_key, operator, name_ja, url, home_type, address, point, point_precision,
     locality_id, access, year_built, facts, source_updated_on, expires_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7,
    ST_SetSRID(ST_MakePoint($8::float8, $9::float8), 4326),
    CASE WHEN $8::float8 IS NULL THEN NULL ELSE 'station' END,
    $10, $11, $12, $13, $14, $15)
  ON CONFLICT (source_id, source_key) DO UPDATE SET
    operator = CASE WHEN excluded.operator <> '' THEN excluded.operator ELSE h.operator END,
    name_ja = CASE WHEN excluded.name_ja <> '' THEN excluded.name_ja ELSE h.name_ja END,
    url = excluded.url,
    home_type = CASE WHEN $16 THEN excluded.home_type ELSE h.home_type END,
    address = coalesce(excluded.address, h.address),
    point = CASE WHEN h.point_precision IN ('block', 'town') THEN h.point
      ELSE coalesce(excluded.point, h.point) END,
    point_precision = CASE WHEN h.point_precision IN ('block', 'town') THEN h.point_precision
      ELSE coalesce(excluded.point_precision, h.point_precision) END,
    locality_id = CASE WHEN h.point_precision IN ('block', 'town') THEN h.locality_id
      ELSE coalesce(excluded.locality_id, h.locality_id) END,
    access = CASE WHEN excluded.access <> '[]' THEN excluded.access ELSE h.access END,
    year_built = coalesce(excluded.year_built, h.year_built),
    facts = (h.facts - $17::text[]) || excluded.facts,
    source_updated_on = coalesce(excluded.source_updated_on, h.source_updated_on),
    expires_at = excluded.expires_at,
    updated_at = now()
  RETURNING house_id, address, xmax = 0 AS is_new`;

const ROOM_SQL = `
  INSERT INTO public.rooms AS r
    (house_id, source_key, label, room_type, layout, size_sqm, floor, own_bath, own_toilet,
     own_kitchen, furnished, rent_yen, fees, monthly_known_yen, sunk_known_yen, cash_known_yen,
     unknown_fees, min_months, term_months, available_from, status, bedrooms, facts, preview_url,
     advertiser, advert_updated_on, first_seen_at, last_seen_at, checked_at, check_result, closer_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
    $19, $20, $21, $22, $23, $24, $25, $26, $26, $27, $28, $27)
  ON CONFLICT (house_id, source_key) DO UPDATE SET
    label = coalesce(excluded.label, r.label),
    room_type = excluded.room_type, layout = excluded.layout, size_sqm = excluded.size_sqm,
    floor = excluded.floor,
    own_bath = coalesce(excluded.own_bath, r.own_bath),
    own_toilet = coalesce(excluded.own_toilet, r.own_toilet),
    own_kitchen = coalesce(excluded.own_kitchen, r.own_kitchen),
    furnished = coalesce(excluded.furnished, r.furnished),
    rent_yen = excluded.rent_yen, fees = excluded.fees,
    monthly_known_yen = excluded.monthly_known_yen, sunk_known_yen = excluded.sunk_known_yen,
    cash_known_yen = excluded.cash_known_yen, unknown_fees = excluded.unknown_fees,
    min_months = coalesce(excluded.min_months, r.min_months),
    term_months = coalesce(excluded.term_months, r.term_months),
    available_from = excluded.available_from, status = excluded.status,
    bedrooms = excluded.bedrooms, facts = excluded.facts,
    preview_url = coalesce(excluded.preview_url, r.preview_url),
    advertiser = coalesce(excluded.advertiser, r.advertiser),
    advert_updated_on = coalesce(excluded.advert_updated_on, r.advert_updated_on),
    last_seen_at = greatest(r.last_seen_at, excluded.last_seen_at),
    checked_at = coalesce(excluded.checked_at, r.checked_at),
    check_result = coalesce(excluded.check_result, r.check_result),
    closer_at = coalesce(excluded.closer_at,
      CASE WHEN r.rent_yen IS NOT DISTINCT FROM excluded.rent_yen THEN r.closer_at END),
    reported_gone_at = CASE WHEN excluded.check_result = 'open' THEN NULL
      ELSE r.reported_gone_at END,
    updated_at = now()
  RETURNING room_id`;

export async function noteChange(
  db: Db,
  roomId: string,
  at: Date,
  status: RoomStatus,
  rentYen: number | null,
): Promise<void> {
  await db.query(
    `INSERT INTO public.room_changes (room_id, at, status, rent_yen) VALUES ($1, $2, $3, $4)
     ON CONFLICT (room_id, at) DO UPDATE
       SET status = excluded.status, rent_yen = excluded.rent_yen`,
    [roomId, at, status, rentYen],
  );
}

interface Context {
  db: Db;
  sourceId: string;
  now: Date;
  expiresAt: Date | null;
  book: StationBook;
  // A crawl closes what it no longer finds only once the whole read is judged, in read-health.
  closesUnlisted: boolean;
  // Who runs the share houses this page showed for the first time.
  newOperators: string[];
}

async function saveHouse(ctx: Context, house: HouseDraft): Promise<string> {
  const stops = resolveStops(ctx.book, house.stops, house.address);
  const access: StationAccess[] = stops.map(({ station, walkMinutes }) => ({
    stationGroupId: station.id,
    walkMinutes: walkMinutes ?? ASSUMED_WALK_MINUTES,
    stated: walkMinutes !== null,
  }));
  const nearest = stops[0]?.station;
  const { rows } = await ctx.db.query(HOUSE_SQL, [
    ctx.sourceId,
    house.key,
    house.operator,
    house.name,
    house.url,
    house.homeType,
    house.address,
    nearest?.lon ?? null,
    nearest?.lat ?? null,
    nearest?.localityId ?? null,
    JSON.stringify(access),
    house.builtYear,
    JSON.stringify(house.facts),
    house.updatedOn,
    ctx.expiresAt,
    house.own,
    PASSING_FACTS,
  ]);
  const { house_id, is_new } = rows[0] as { house_id: string; is_new: boolean };
  if (is_new && house.homeType === "share_house") ctx.newOperators.push(house.operator);
  return house_id;
}

async function storedRooms(db: Db, houseId: string): Promise<Map<string, StoredRoom>> {
  const { rows } = await db.query(
    `SELECT room_id, source_key, layout, size_sqm, floor, rent_yen, fees, status,
       available_from::text, bedrooms, facts
     FROM public.rooms WHERE house_id = $1`,
    [houseId],
  );
  return new Map((rows as StoredRoom[]).map((room) => [room.source_key, room]));
}

// A source kept for a day forgets its rooms, so there a room seen for the first time is no news.
const hasOpened = ({ expiresAt }: Context, { room, before }: Merged): boolean =>
  room.status === "open" && (before ? before.status !== "open" : expiresAt === null);

async function saveRoom(ctx: Context, houseId: string, merged: Merged): Promise<string> {
  const { room } = merged;
  const summary = feeSummary(room.fees);
  const isUnit = room.roomType === "unit";
  // A flat that says how its bath and toilet are laid out has both.
  const ownBath = isUnit && room.facts.separate_bath_toilet !== undefined ? true : null;
  const ownKitchen = isUnit && /K/i.test(room.layout ?? "") ? true : null;
  const checkedAt = room.own ? ctx.now : null;
  const isKnown = room.own && room.status !== "unknown";
  const { rows } = await ctx.db.query(ROOM_SQL, [
    houseId,
    room.key,
    room.label,
    room.roomType,
    room.layout,
    room.sizeSqm,
    room.floor,
    ownBath,
    ownKitchen,
    room.facts.furnished ?? null,
    room.rentYen,
    JSON.stringify(room.fees),
    summary.monthlyKnownYen,
    summary.sunkKnownYen,
    summary.cashKnownYen,
    FEE_KEYS.filter((key) => room.fees[key].state === "unknown").length,
    room.minMonths,
    room.termMonths,
    room.availableFrom,
    room.status,
    JSON.stringify(room.bedrooms),
    JSON.stringify(room.facts),
    room.previewUrl,
    room.advertiser,
    room.updatedOn,
    ctx.now,
    checkedAt,
    isKnown ? room.status : null,
  ]);
  const roomId = (rows[0] as { room_id: string }).room_id;
  if (merged.changed) await noteChange(ctx.db, roomId, ctx.now, room.status, room.rentYen);
  if (hasOpened(ctx, merged)) {
    await enqueue(ctx.db, roomOpenedJob, { v: 1, roomId, openedAt: ctx.now.toISOString() });
  }
  await savePhotos(ctx.db, houseId, isUnit ? roomId : null, room);
  return roomId;
}

// Addresses only. The picture itself is never kept.
async function savePhotos(
  db: Db,
  houseId: string,
  roomId: string | null,
  room: RoomDraft,
): Promise<void> {
  const photos = room.photos
    .filter(({ url }) => url !== room.planUrl)
    .slice(0, MAX_PHOTOS)
    .map(({ url, label }) => ({ url, label, type: /間取|floor ?plan/i.test(label) ? PLAN : null }));
  if (room.planUrl) photos.push({ url: room.planUrl, label: "", type: PLAN });
  if (photos.length === 0) return;
  await db.query(
    `INSERT INTO public.house_photos (house_id, room_id, url, room_type, tags)
     SELECT DISTINCT ON (p.url) $1::bigint, $2::bigint, p.url, p.type,
       CASE WHEN p.label <> '' THEN ARRAY[p.label] END
     FROM unnest($3::text[], $4::text[], $5::text[]) AS p (url, type, label)
     ORDER BY p.url, p.type NULLS LAST, p.label = ''
     ON CONFLICT (house_id, url) DO NOTHING`,
    [
      houseId,
      roomId,
      photos.map((p) => p.url),
      photos.map((p) => p.type),
      photos.map((p) => p.label),
    ],
  );
}

export async function closeRooms(db: Db, roomIds: readonly string[], now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE public.rooms SET status = 'closed', available_from = NULL, checked_at = $2,
       check_result = 'closed', updated_at = now()
     WHERE room_id = ANY($1::bigint[]) AND status <> 'closed' RETURNING room_id, rent_yen`,
    [roomIds, now],
  );
  for (const room of rows as { room_id: string; rent_yen: number | null }[]) {
    await noteChange(db, room.room_id, now, "closed", room.rent_yen);
  }
  return rows.length;
}

async function saveHome(ctx: Context, house: HouseDraft, saved: Saved): Promise<void> {
  const houseId = await saveHouse(ctx, house);
  const before = await storedRooms(ctx.db, houseId);
  saved.houseIds.push(houseId);
  const seen = new Set<string>();
  for (const draft of house.rooms) {
    if (seen.has(draft.key)) continue;
    seen.add(draft.key);
    const merged = mergeRoom(draft, before.get(draft.key), ctx.now);
    saved.roomIds.push(await saveRoom(ctx, houseId, merged));
    if (merged.changed) saved.changed++;
    if (merged.room.status === "open") saved.free++;
  }
  if (!house.complete || !ctx.closesUnlisted) return;
  const gone = [...before.values()].filter((room) => !seen.has(room.source_key));
  saved.closed += await closeRooms(
    ctx.db,
    gone.map((room) => room.room_id),
    ctx.now,
  );
}

// A home's own page that counts more free rooms than it was read to have hides a failed row.
function rowsFailed(read: ReadResult, page: SaveInput["page"]): number {
  const { rejected, rooms, statedFree } = read;
  if (rejected.length > 0 || statedFree === null || page !== "home") return rejected.length;
  const free = rooms.filter(({ status }) => status === "open" || status === "soon").length;
  return Math.max(0, statedFree - free);
}

export async function saveRead(db: Db, input: SaveInput): Promise<Saved> {
  const { sourceId, url, read, now, page, home } = input;
  const found = await db.query(
    "SELECT name, kind, door, keep_hours FROM public.listing_sources WHERE source_id = $1",
    [sourceId],
  );
  const source = found.rows[0] as
    { name: string; kind: SourceKind; door: SourceDoor; keep_hours: number | null } | undefined;
  if (!source) throw new Error(`Unknown source ${sourceId}`);
  const site = siteById(sourceId);
  // One order for everyone, so two pages saved at once cannot wait for each other.
  const houses = draftHomes({ url, read, source, site, page, home }).sort((a, b) =>
    a.key.localeCompare(b.key, "en"),
  );
  const keepMs = source.keep_hours === null ? null : source.keep_hours * HOUR_MS;
  const expiresAt = keepMs === null ? null : new Date(now.getTime() + keepMs);
  const book = await stationBook(db);
  const saved: Saved = { houseIds: [], roomIds: [], free: 0, changed: 0, closed: 0 };
  await inTransaction(db, async (client) => {
    // Only a crawl reads a stored source without naming the home it is about.
    const closesUnlisted = source.door !== "stored" || home !== undefined;
    const ctx: Context = {
      db: client,
      sourceId,
      now,
      expiresAt,
      book,
      closesUnlisted,
      newOperators: [],
    };
    await client.query(`SELECT pg_advisory_xact_lock_shared(${BLOCK_LOCK})`);
    const blocks = await loadBlocks(client);
    for (const house of blocks.allowed(sourceId, houses)) await saveHome(ctx, house, saved);
    await countOperators(client, { site: sourceId, kind: source.kind }, ctx.newOperators);
    await client.query(
      `UPDATE public.source_pages SET rooms_found = $3, rooms_free = $4, rows_failed = $5,
         shows_all = $6
       WHERE source_id = $1 AND url = $2`,
      [
        sourceId,
        url,
        read.rooms.length + read.houses.length,
        saved.free,
        rowsFailed(read, page),
        houses.length === 1 && houses[0]!.complete,
      ],
    );
  });
  return saved;
}

// Deletes rooms and houses. Returns the houses left behind that pointed at one of them.
export async function deleteHomes(
  db: Db,
  houseIds: readonly string[],
  roomIds: readonly string[],
): Promise<string[]> {
  const untied = await db.query(
    `WITH houses AS (UPDATE public.houses SET duplicate_of = NULL, updated_at = now()
       WHERE duplicate_of = ANY($1::bigint[]) RETURNING house_id),
     rooms AS (UPDATE public.rooms SET twin_of = NULL, updated_at = now()
       WHERE twin_of = ANY($2::bigint[])
         OR twin_of IN (SELECT room_id FROM public.rooms WHERE house_id = ANY($1::bigint[]))
       RETURNING house_id)
     SELECT house_id FROM houses UNION SELECT house_id FROM rooms`,
    [houseIds, roomIds],
  );
  await db.query(
    `UPDATE public.houses SET updated_at = now() WHERE house_id IN
       (SELECT house_id FROM public.rooms WHERE room_id = ANY($1::bigint[]))`,
    [roomIds],
  );
  await db.query("DELETE FROM public.rooms WHERE room_id = ANY($1::bigint[])", [roomIds]);
  await db.query("DELETE FROM public.houses WHERE house_id = ANY($1::bigint[])", [houseIds]);
  return (untied.rows as { house_id: string }[])
    .map((row) => row.house_id)
    .filter((id) => !houseIds.includes(id));
}

// Homes from a source that may only be looked up live, and rooms of theirs no page has named since.
export async function deleteExpired(db: Db): Promise<{ houses: number; rooms: number }> {
  const result = await inTransaction(db, async (client) => {
    const stale = await client.query(
      `SELECT r.room_id
       FROM public.houses h JOIN public.listing_sources s USING (source_id)
       LEFT JOIN public.rooms r USING (house_id)
       WHERE h.expires_at <= now()
         OR (s.keep_hours IS NOT NULL AND r.last_seen_at <= now() - s.keep_hours * interval '1 hour')`,
    );
    const rooms = (stale.rows as { room_id: string | null }[]).flatMap((r) => r.room_id ?? []);
    const doomed = await client.query(
      "SELECT house_id FROM public.houses WHERE expires_at <= now()",
    );
    const houses = (doomed.rows as { house_id: string }[]).map((row) => row.house_id);
    const untied = await deleteHomes(client, houses, rooms);
    return { houses: houses.length, rooms: rooms.length, untied };
  });
  // Two adverts that both pointed at a deleted one are still the same room.
  await tieTwins(db, result.untied);
  return { houses: result.houses, rooms: result.rooms };
}
