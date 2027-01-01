import { closeRooms, enqueue, inTransaction, pageKey } from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { hasCollapsed, pagesRead, siteToCrawl, tooManyFailed } from "../changed.js";
import { defineJob } from "../queue.js";
import { sourcesOnSchedule } from "../schedule.js";
import fetchHouse from "./fetch-house.js";

const PAUSE_MS = 24 * 60 * 60 * 1000;
// How often pages that did not load are tried again before the crawl is judged without them.
export const MAX_ROUNDS = 3;
const MAX_UNREAD_SHARE = 0.1;

export interface Crawl {
  sourceId: string;
  startedAt: string;
  homes: string[];
  resting: string[];
}

export interface Verdict {
  // "stopped": the source was switched off or paused before the end.
  state: "healthy" | "unfinished" | "paused" | "stopped";
  why: string;
  unread: string[];
  closed: number;
}

interface StoredRoom {
  roomId: string;
  houseKey: string;
  isNew: boolean;
  isSeen: boolean;
  isOffered: boolean;
  seenAt: Date;
}

async function roomsOf(db: Pool, sourceId: string, startedAt: Date): Promise<StoredRoom[]> {
  const { rows } = await db.query<StoredRoom>(
    `SELECT r.room_id::text AS "roomId", h.source_key AS "houseKey",
       r.first_seen_at >= $2 AS "isNew", r.last_seen_at >= $2 AS "isSeen",
       r.status <> 'closed' AS "isOffered", r.last_seen_at AS "seenAt"
     FROM public.rooms r JOIN public.houses h USING (house_id)
     WHERE h.source_id = $1`,
    [sourceId, startedAt],
  );
  return rows;
}

// Someone may have checked a room while the crawl was being judged, so its date is read once more.
async function closeUnseen(db: Pool, roomIds: string[], startedAt: Date): Promise<number> {
  return inTransaction(db, async (client) => {
    const { rows } = await client.query(
      `SELECT room_id::text AS id FROM public.rooms
       WHERE room_id = ANY($1::bigint[]) AND last_seen_at < $2 ORDER BY room_id FOR UPDATE`,
      [roomIds, startedAt],
    );
    const ids = (rows as { id: string }[]).map((row) => row.id);
    return closeRooms(client, ids, new Date());
  });
}

async function pauseSource(db: Pool, sourceId: string): Promise<void> {
  await db.query(
    `UPDATE public.listing_sources SET paused_until = greatest(coalesce(paused_until, $2), $2)
     WHERE source_id = $1`,
    [sourceId, new Date(Date.now() + PAUSE_MS)],
  );
}

/**
 * Closes the rooms a finished crawl no longer found, or pauses the source and closes nothing.
 * `acceptDrop` is a person saying that the site really has that many fewer rooms.
 */
export async function judgeCrawl(
  db: Pool,
  { sourceId, startedAt, homes, resting }: Crawl,
  { acceptDrop = false } = {},
): Promise<Verdict> {
  const since = new Date(startedAt);
  const verdict = (state: Verdict["state"], why: string, unread: string[] = []): Verdict => ({
    state,
    why,
    unread,
    closed: 0,
  });
  if (!(await sourcesOnSchedule(db)).includes(sourceId)) {
    return verdict("stopped", "The source was paused or switched off before the end");
  }
  const everRead = await pagesRead(db, sourceId, new Date(0));
  const pages = everRead.filter((page) => page.readAt >= since);
  const readKeys = new Set(pages.map((page) => pageKey(page.url)));
  const wholeKeys = new Set(pages.filter((page) => page.showsAll).map(({ url }) => pageKey(url)));
  const unread = homes.filter((url) => !readKeys.has(pageKey(url)));
  const unreadKeys = new Set(unread.map(pageKey));
  const restingKeys = new Set(resting.map(pageKey));
  const listed = new Set([...homes, ...resting].map(pageKey));

  // Nothing is known about rooms whose page was not opened.
  const rooms = await roomsOf(db, sourceId, since);
  const judged = rooms.filter(
    ({ houseKey }) => !unreadKeys.has(houseKey) && !restingKeys.has(houseKey),
  );
  const seen = judged.filter((room) => room.isSeen);
  const missing = judged.filter((room) => !room.isSeen && room.isOffered);
  // The limit is about the whole source, so pages at rest count as they were last read.
  const counted = everRead.filter(
    ({ url, readAt }) => readAt >= since || restingKeys.has(pageKey(url)),
  );
  const failed = counted.reduce((sum, page) => sum + page.failed, 0);
  const readAt = new Map(counted.map((page) => [pageKey(page.url), page.readAt]));
  const passed = rooms.filter(({ houseKey, seenAt }) => {
    const at = readAt.get(houseKey);
    return at !== undefined && seenAt >= at;
  }).length;

  let problem: string | null = null;
  if (listed.size === 0) problem = "The site's list names no homes";
  else if (tooManyFailed(failed, passed)) {
    problem = `${failed} of ${failed + passed} rows failed the checks`;
  } else if (!acceptDrop) {
    // Among the pages read now. Pages at rest would hide that every page read had gone empty.
    const known = seen.filter((room) => !room.isNew).length;
    if (hasCollapsed(missing.length, known)) {
      problem = `${missing.length} of ${missing.length + known} rooms are no longer found`;
    }
  }
  if (problem) {
    await pauseSource(db, sourceId);
    return verdict("paused", `${problem}. Nothing was closed. The reader needs a look`, unread);
  }
  if (unread.length > homes.length * MAX_UNREAD_SHARE) {
    return verdict("unfinished", `${unread.length} of ${homes.length} pages not read`, unread);
  }

  // A home may be stored under another address than its list gives. Then a missing one proves nothing.
  const usesListedKeys = seen.every(({ houseKey }) => listed.has(houseKey));
  const isGone = ({ houseKey }: StoredRoom): boolean =>
    listed.has(houseKey) ? wholeKeys.has(houseKey) : usesListedKeys && unread.length === 0;
  const gone = missing.filter(isGone).map((room) => room.roomId);
  const closed = await closeUnseen(db, gone, since);
  const why = `${readKeys.size} pages read, ${seen.length} rooms found, ${closed} closed`;
  return { state: "healthy", why, unread, closed };
}

const readHealth = defineJob({
  name: "read_health",
  payload: z.object({
    v: z.literal(1),
    sourceId: z.string(),
    startedAt: z.iso.datetime(),
    homes: z.array(z.string()),
    resting: z.array(z.string()),
    round: z.number().int().min(1),
  }),
  key: ({ sourceId }) => `health:${sourceId}`,
  queue: ({ sourceId }) => `site:${sourceId}`,
  // After every page of its own crawl, which wait in the same queue.
  priority: 2,
  retries: 5,
  run: async (crawl, { db, log }) => {
    const { sourceId, startedAt, round } = crawl;
    const pages = await pagesRead(db, sourceId, new Date(startedAt));
    const read = new Set(pages.map((page) => pageKey(page.url)));
    const unread = crawl.homes.filter((url) => !read.has(pageKey(url)));
    if (unread.length > 0 && round < MAX_ROUNDS && (await siteToCrawl(db, sourceId))) {
      await inTransaction(db, async (client) => {
        for (const url of unread) {
          await enqueue(client, fetchHouse, { v: 1, sourceId, url, startedAt });
        }
        await enqueue(client, readHealth, { ...crawl, round: round + 1 });
      });
      log(`${sourceId}: ${unread.length} pages did not load, trying them again`);
      return;
    }
    const { state, why } = await judgeCrawl(db, crawl);
    log(`${sourceId} ${state}: ${why}`);
  },
});

export default readHealth;
