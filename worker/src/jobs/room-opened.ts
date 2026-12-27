import { WATCH_KEEP_DAYS } from "@tokyo/shared";
import { roomOpenedJob } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { chatRanking, roomsInTop3 } from "../notify/chat-ranking.js";
import { recordNews } from "../notify/record.js";
import { defineJob } from "../queue.js";

interface Opening {
  // The building, and the room, whichever site advertises them.
  root: string;
  twins: string[];
}

interface Watcher {
  sessionId: string;
  watchId: string;
  kind: "house" | "top3";
}

// Nothing when the room has closed since, or another advert for it has been open for over a day.
const OPENING = `
  WITH opened AS (
    SELECT coalesce(h.duplicate_of, h.house_id) AS root, coalesce(r.twin_of, r.room_id) AS twin
    FROM public.rooms r JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE r.room_id = $1 AND r.status = 'open' AND s.enabled
      AND (h.expires_at IS NULL OR h.expires_at > now())
      AND NOT EXISTS (SELECT 1 FROM public.room_changes c
        WHERE c.room_id = r.room_id AND c.at > $2 AND c.status <> 'open')
  ), twins AS (
    SELECT r.room_id, r.status FROM public.rooms r, opened
    WHERE r.room_id = opened.twin OR r.twin_of = opened.twin)
  SELECT root::text, ARRAY(SELECT room_id::text FROM twins) AS twins FROM opened
  WHERE NOT EXISTS (
    SELECT 1 FROM twins t WHERE t.room_id <> $1 AND t.status = 'open'
      AND NOT EXISTS (SELECT 1 FROM public.room_changes c WHERE c.room_id = t.room_id
        AND c.status = 'open' AND c.at > $2::timestamptz - interval '1 day'))`;

// One line a person: a watch on the house itself needs no ranking, so it goes first. A room that
// closes and opens again within a day is not news twice.
const WATCHERS = `
  SELECT DISTINCT ON (w.session_id) w.session_id AS "sessionId", w.watch_id::text AS "watchId", w.kind
  FROM public.watches w JOIN public.agent_sessions s ON s.id = w.session_id
  WHERE w.created_at < $1 AND s.updated_at > now() - make_interval(days => $5)
    AND (w.kind = 'top3' OR (w.source_id, w.source_key) IN (
      SELECT h.source_id, h.source_key FROM public.houses h
      WHERE coalesce(h.duplicate_of, h.house_id) = $2::bigint))
    AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.session_id = w.session_id
      AND (n.dedupe_key = $3 OR (n.room_id = ANY($4::bigint[])
                                 AND n.created_at > now() - interval '1 day')))
  ORDER BY w.session_id, w.kind`;

async function entersTop3(db: Pool, sessionId: string, twins: readonly string[]): Promise<boolean> {
  const chat = await chatRanking(db, sessionId);
  if (!chat) return false;
  const rooms = roomsInTop3(chat.ranking);
  return twins.some((room) => rooms.includes(room));
}

export async function tellWatchers(
  db: Pool,
  roomId: string,
  openedAt: string,
  log: (message: string) => void = () => {},
): Promise<void> {
  // A first crawl adds a job for every room of a site, so this is asked before anything else.
  const { rows: watched } = await db.query(
    "SELECT 1 FROM public.watches WHERE created_at < $1 LIMIT 1",
    [openedAt],
  );
  if (watched.length === 0) return;
  const { rows: openings } = await db.query<Opening>(OPENING, [roomId, openedAt]);
  const opening = openings[0];
  if (!opening) return;

  // Rooms of one house that open together are one piece of news.
  const dedupeKey = `${opening.root}:${openedAt}`;
  const { rows: watchers } = await db.query<Watcher>(WATCHERS, [
    openedAt,
    opening.root,
    dedupeKey,
    opening.twins,
    WATCH_KEEP_DAYS,
  ]);
  const failures: unknown[] = [];
  for (const watcher of watchers) {
    try {
      const { kind, sessionId } = watcher;
      if (kind === "top3" && !(await entersTop3(db, sessionId, opening.twins))) continue;
      const channel = await recordNews(db, { ...watcher, dedupeKey, roomId, openedAt });
      if (channel) log(`Room ${roomId} opened: one ${kind} watch, ${channel}`);
    } catch (error) {
      // One person's trouble must not keep the news from the others.
      failures.push(error);
    }
  }
  // Tried again; those who were told are skipped.
  if (failures.length > 0) throw failures[0];
}

export default defineJob({
  ...roomOpenedJob,
  run: ({ roomId, openedAt }, { db, log }) => tellWatchers(db, roomId, openedAt, log),
});
