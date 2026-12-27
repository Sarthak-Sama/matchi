// Takes a home down on request: blocks its pages and removes what is stored of it. Saved homes,
// watches and messages stay, and say that it is no longer listed.
import { roomNumberKey } from "../homes/same-home.js";
import { addressKey, BLOCK_LOCK, Blocks, roomAddress } from "./blocked-homes.js";
import { pageKey } from "./home-drafts.js";
import type { Db } from "./open-page.js";
import { deleteHomes } from "./save-homes.js";
import { tieTwins } from "./tie-twins.js";
import { inTransaction } from "./transaction.js";

const UNLISTED = "No longer listed";

export interface TakeDown {
  address: string;
  // A room's number, for one without a page of its own.
  room?: string | undefined;
  reason: string;
  // A role such as "the operator", not a person's name.
  askedBy: string;
}

export interface TakenDown {
  houses: number;
  rooms: number;
  handedOver: number;
  // Other adverts of the same home, which stay until blocked too.
  alsoAt: string[];
}

interface Found {
  houseId: string;
  sourceId: string;
  houseKey: string;
  url: string;
  rooms: { roomId: string; key: string; label: string | null }[];
}

interface NewBlock {
  addressKeys: string[];
  sourceId: string | null;
  houseKey: string | null;
  roomKey: string | null;
  removed: string[];
}

const hostOf = (address: string): string => new URL(address).hostname.replace(/^www\./, "");

async function housesOfSite(db: Db, address: string): Promise<Found[]> {
  const { rows } = await db.query(
    `SELECT h.house_id::text AS "houseId", h.source_id AS "sourceId",
       h.source_key AS "houseKey", h.url,
       coalesce(json_agg(json_build_object('roomId', r.room_id::text, 'key', r.source_key,
         'label', r.label)) FILTER (WHERE r.room_id IS NOT NULL), '[]') AS rooms
     FROM public.houses h LEFT JOIN public.rooms r USING (house_id)
     WHERE strpos(lower(h.url), $1) > 0 GROUP BY h.house_id`,
    [hostOf(address)],
  );
  return rows as Found[];
}

const houseBlock = (address: string, house: Found): NewBlock => ({
  addressKeys: [
    ...new Set(
      [
        addressKey(address),
        addressKey(house.url),
        ...house.rooms.map((room) => roomAddress(house.url, room.key)),
      ].filter((key) => key !== null),
    ),
  ],
  sourceId: house.sourceId,
  houseKey: house.houseKey,
  roomKey: null,
  removed: [house.houseId],
});

const roomBlock = (house: Found, room: Found["rooms"][number]): NewBlock => ({
  addressKeys: [roomAddress(house.url, room.key)].filter((key) => key !== null),
  sourceId: house.sourceId,
  houseKey: house.houseKey,
  roomKey: room.key,
  removed: [`room:${room.roomId}`],
});

// The house at this address, or else the room whose own page it is.
function blocksFor({ address, room }: TakeDown, houses: readonly Found[]): NewBlock[] {
  const key = addressKey(address);
  const here = houses.filter(
    (house) => addressKey(house.url) === key || house.houseKey === pageKey(address),
  );
  if (room !== undefined) {
    const number = roomNumberKey(room);
    const named = here.flatMap((house) =>
      house.rooms
        .filter(({ label }) => label === room || (number && roomNumberKey(label) === number))
        .map((one) => roomBlock(house, one)),
    );
    if (named.length === 0) throw new Error(`No stored room ${room} at that address`);
    return named;
  }
  if (here.length > 0) return here.map((house) => houseBlock(address, house));
  const rooms = houses.flatMap((house) =>
    house.rooms
      .filter((one) => roomAddress(house.url, one.key) === key)
      .map((one) => roomBlock(house, one)),
  );
  if (rooms.length > 0) return rooms;
  // Nothing stored: the page is kept out from now on.
  return [{ addressKeys: [key], sourceId: null, houseKey: null, roomKey: null, removed: [] }];
}

async function handedOverIds(db: Db, address: string, blocks: Blocks): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT member_home_id AS id, site, source_url AS "sourceUrl",
       home->'house'->>'url' AS url, home->'room'->>'label' AS label
     FROM public.member_homes
     WHERE strpos(lower(coalesce(source_url, '') || ' ' || coalesce(home->'house'->>'url', '')),
       $1) > 0`,
    [hostOf(address)],
  );
  type Row = { id: string; site: string | null; sourceUrl: string | null };
  return (rows as (Row & { url: string | null; label: string | null })[])
    .filter((row) => blocks.hasHandedOver(row.site, row.sourceUrl, row))
    .map((row) => row.id);
}

// What people kept stays theirs, under a name that says what happened.
async function markUnlisted(db: Db, houseIds: string[], roomIds: string[]): Promise<void> {
  await db.query(
    `UPDATE public.watches w SET name = $2 WHERE w.kind = 'house' AND (w.house_id = ANY($1::bigint[])
       OR (w.source_id, w.source_key) IN
         (SELECT source_id, source_key FROM public.houses WHERE house_id = ANY($1::bigint[])))`,
    [houseIds, UNLISTED],
  );
  await db.query("UPDATE public.notifications SET name = $2 WHERE room_id = ANY($1::bigint[])", [
    roomIds,
    UNLISTED,
  ]);
  await db.query(
    `UPDATE public.inquiries SET home_name = home_name || ' (no longer listed)'
     WHERE house_id = ANY($1::bigint[]) AND home_name NOT LIKE '% (no longer listed)'`,
    [houseIds],
  );
}

// A shared room's photos are kept with its house; only its preview is known to be its own.
async function deleteOwnPreviews(db: Db, roomIds: string[]): Promise<void> {
  await db.query(
    `DELETE FROM public.house_photos p USING public.rooms r
     WHERE r.room_id = ANY($1::bigint[]) AND p.house_id = r.house_id AND p.url = r.preview_url
       AND NOT EXISTS (SELECT 1 FROM public.rooms o WHERE o.house_id = r.house_id
         AND o.preview_url = p.url AND o.room_id <> ALL($1::bigint[]))`,
    [roomIds],
  );
}

async function otherAdverts(db: Db, houseIds: string[]): Promise<string[]> {
  const { rows } = await db.query(
    `WITH mine AS (SELECT coalesce(duplicate_of, house_id) AS root FROM public.houses
       WHERE house_id = ANY($1::bigint[]))
     SELECT url FROM public.houses
     WHERE coalesce(duplicate_of, house_id) IN (SELECT root FROM mine)
       AND house_id <> ALL($1::bigint[]) ORDER BY url`,
    [houseIds],
  );
  return (rows as { url: string }[]).map((row) => row.url);
}

export async function takeDown(db: Db, request: TakeDown): Promise<TakenDown> {
  const { result, untied } = await inTransaction(db, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(${BLOCK_LOCK})`);
    const blocks = blocksFor(request, await housesOfSite(client, request.address));
    const removed = blocks.flatMap((block) => block.removed);
    const houseIds = removed.filter((id) => !id.startsWith("room:"));
    const roomIds = removed.flatMap((id) => (id.startsWith("room:") ? id.slice(5) : []));
    const handedOver = await handedOverIds(client, request.address, new Blocks(blocks));
    for (const block of blocks) {
      await client.query(
        `INSERT INTO public.blocked_homes
           (address, address_keys, source_id, house_key, room_key, removed, reason, asked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          request.address,
          block.addressKeys,
          block.sourceId,
          block.houseKey,
          block.roomKey,
          [...block.removed, ...handedOver.map((id) => `m:${id}`)],
          request.reason,
          request.askedBy,
        ],
      );
    }
    const alsoAt = await otherAdverts(client, houseIds);
    const { rows } = await client.query(
      `SELECT room_id::text AS id FROM public.rooms
       WHERE house_id = ANY($1::bigint[]) OR room_id = ANY($2::bigint[])`,
      [houseIds, roomIds],
    );
    const gone = (rows as { id: string }[]).map((row) => row.id);
    await markUnlisted(client, houseIds, gone);
    await deleteOwnPreviews(client, roomIds);
    await client.query("DELETE FROM public.member_homes WHERE member_home_id = ANY($1::uuid[])", [
      handedOver,
    ]);
    const untied = await deleteHomes(client, houseIds, roomIds);
    const counts = { houses: houseIds.length, rooms: gone.length, handedOver: handedOver.length };
    return { result: { ...counts, alsoAt }, untied };
  });
  await tieTwins(db, untied);
  return result;
}

export interface BlockedHome {
  address: string;
  roomKey: string | null;
  reason: string;
  askedBy: string;
  createdAt: Date;
}

export async function blockedHomes(db: Db): Promise<BlockedHome[]> {
  const { rows } = await db.query(
    `SELECT address, room_key AS "roomKey", reason, asked_by AS "askedBy",
       created_at AS "createdAt" FROM public.blocked_homes ORDER BY block_id`,
  );
  return rows as BlockedHome[];
}

// Lets the home in again. It comes back when its source next reads it.
export async function putBack(db: Db, address: string): Promise<number> {
  const { rows } = await db.query(
    "SELECT block_id, address, address_keys FROM public.blocked_homes",
  );
  const key = addressKey(address);
  const ids = (rows as { block_id: string; address: string; address_keys: string[] }[])
    .filter((row) => addressKey(row.address) === key || row.address_keys.includes(key))
    .map((row) => row.block_id);
  await db.query("DELETE FROM public.blocked_homes WHERE block_id = ANY($1::bigint[])", [ids]);
  return ids.length;
}
