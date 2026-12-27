import {
  MAX_WATCHED_HOUSES,
  type WatchNews,
  type WatchedHouse,
  type WatchesView,
} from "@tokyo/shared";
import { inTransaction, type Db } from "@tokyo/shared/server";

import type { Config } from "../config.js";
import { homeDb, rowsOf, type DbPool } from "../db.js";

export type WatchConfig = Pick<Config, "ALERTS_ENABLED" | "HOMES_SAMPLE" | "VAPID_PUBLIC_KEY">;

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const MAX_BROWSERS = 5;
const NEWS_SHOWN = 10;
// 65 bytes, as browsers expect it.
const PUBLIC_KEY = /^[\w-]{87}$/;

export const alertKeyOf = ({ ALERTS_ENABLED, VAPID_PUBLIC_KEY }: WatchConfig): string | null =>
  ALERTS_ENABLED && VAPID_PUBLIC_KEY && PUBLIC_KEY.test(VAPID_PUBLIC_KEY) ? VAPID_PUBLIC_KEY : null;

const HOUSES_SQL = `
  SELECT w.watch_id::text AS "watchId", h.house_id::text AS "houseId", w.name, w.url
  FROM public.watches w LEFT JOIN public.houses h
    ON h.source_id = w.source_id AND h.source_key = w.source_key
    AND (h.expires_at IS NULL OR h.expires_at > now())
  WHERE w.session_id = $1 AND w.kind = 'house' ORDER BY w.watch_id`;

const NEWS_SQL = `
  SELECT n.notification_id::text AS id, h.house_id::text AS "houseId", n.name, n.url,
    n.monthly_yen AS "monthlyYen", n.opened_at AS at,
    CASE WHEN r.room_id IS NOT NULL THEN r.status = 'open' END AS "stillOpen"
  FROM public.notifications n LEFT JOIN public.rooms r USING (room_id)
  LEFT JOIN public.houses h USING (house_id)
  WHERE n.session_id = $1 AND n.created_at > now() - interval '14 days'
  ORDER BY n.opened_at DESC, n.notification_id DESC LIMIT $2`;

const LAST_LOOK_SQL = `
  SELECT max(p.read_at) AS at FROM public.source_pages p JOIN public.listing_sources s USING (source_id)
  WHERE p.ok AND s.enabled AND s.door = 'stored' AND (s.kind = 'sample') = $1`;

export async function watchesOf(
  pool: DbPool,
  config: WatchConfig,
  sessionId: string,
): Promise<WatchesView> {
  const [houses, top3, news, [looked]] = await Promise.all([
    rowsOf<WatchedHouse>(pool, HOUSES_SQL, [sessionId]),
    rowsOf(pool, "SELECT 1 FROM public.watches WHERE session_id = $1 AND kind = 'top3'", [
      sessionId,
    ]),
    rowsOf<Omit<WatchNews, "at"> & { at: Date }>(pool, NEWS_SQL, [sessionId, NEWS_SHOWN]),
    rowsOf<{ at: Date | null }>(pool, LAST_LOOK_SQL, [config.HOMES_SAMPLE]),
  ]);
  return {
    houses,
    top3: top3.length > 0,
    alertKey: alertKeyOf(config),
    lastLookedAt: looked?.at?.toISOString() ?? null,
    news: news.map((item) => ({ ...item, at: item.at.toISOString() })),
  };
}

// Coming back counts as a visit, which keeps a watching conversation. An hour is close enough.
export async function noteVisit(pool: DbPool, sessionId: string): Promise<void> {
  await pool.query(
    `UPDATE public.agent_sessions s SET updated_at = now()
     WHERE s.id = $1 AND s.updated_at < now() - interval '1 hour'
       AND EXISTS (SELECT 1 FROM public.watches w WHERE w.session_id = s.id)`,
    [sessionId],
  );
}

// Every change starts by moving updated_at. That holds the conversation's row, so changes to one
// conversation's watches happen one after the other, and the nightly cleanup cannot take it away.
// False when the conversation is gone.
async function change(
  pool: DbPool,
  sessionId: string,
  work: (db: Db) => Promise<void>,
): Promise<boolean> {
  return inTransaction(homeDb(pool), async (db) => {
    const { rows } = await db.query(
      "UPDATE public.agent_sessions SET updated_at = now() WHERE id = $1 RETURNING id",
      [sessionId],
    );
    if (rows.length === 0) return false;
    await work(db);
    return true;
  });
}

export type WatchAnswer = "watching" | "unknown_home" | "too_many" | "no_session";

export async function watchHouse(
  pool: DbPool,
  config: WatchConfig,
  sessionId: string,
  houseId: string,
): Promise<WatchAnswer> {
  let answer: WatchAnswer = "watching";
  const isThere = await change(pool, sessionId, async (db) => {
    const { rows } = await db.query(
      `SELECT h.source_id, h.source_key, h.url,
         CASE WHEN h.expires_at IS NULL THEN coalesce(nullif(h.name_en, ''), nullif(h.name_ja, ''))
           END AS name
       FROM public.houses h JOIN public.listing_sources s USING (source_id)
       WHERE h.house_id = $1 AND s.enabled AND (s.kind = 'sample') = $2
         AND (h.expires_at IS NULL OR h.expires_at > now())`,
      [houseId, config.HOMES_SAMPLE],
    );
    const house = rows[0] as
      { source_id: string; source_key: string; url: string; name: string | null } | undefined;
    if (!house) {
      answer = "unknown_home";
      return;
    }
    const others = await db.query(
      `SELECT 1 FROM public.watches WHERE session_id = $1 AND kind = 'house'
         AND (source_id, source_key) <> ($2, $3)`,
      [sessionId, house.source_id, house.source_key],
    );
    if (others.rows.length >= MAX_WATCHED_HOUSES) {
      answer = "too_many";
      return;
    }
    await db.query(
      `INSERT INTO public.watches (session_id, kind, house_id, source_id, source_key, name, url)
       VALUES ($1, 'house', $2, $3, $4, $5, $6)
       ON CONFLICT (session_id, source_id, source_key) WHERE kind = 'house' DO NOTHING`,
      [sessionId, houseId, house.source_id, house.source_key, house.name, house.url],
    );
  });
  return isThere ? answer : "no_session";
}

// adverts: the live ones already in the top 3, which the person has seen.
export async function watchTop3(
  pool: DbPool,
  sessionId: string,
  adverts: readonly string[],
): Promise<WatchAnswer> {
  const isThere = await change(pool, sessionId, async (db) => {
    await db.query(
      `INSERT INTO public.watches (session_id, kind, known_adverts) VALUES ($1, 'top3', $2)
       ON CONFLICT (session_id) WHERE kind = 'top3' DO NOTHING`,
      [sessionId, adverts],
    );
  });
  return isThere ? "watching" : "no_session";
}

// The browsers' addresses go with the last watch.
async function endWatches(
  pool: DbPool,
  sessionId: string,
  where: string,
  params: readonly unknown[],
): Promise<void> {
  await change(pool, sessionId, async (db) => {
    await db.query(`DELETE FROM public.watches w WHERE w.session_id = $1 AND ${where}`, [
      sessionId,
      ...params,
    ]);
    await db.query(
      `DELETE FROM public.push_subscriptions p WHERE p.session_id = $1
         AND NOT EXISTS (SELECT 1 FROM public.watches w WHERE w.session_id = $1)`,
      [sessionId],
    );
  });
}

export const stopTop3 = (pool: DbPool, sessionId: string): Promise<void> =>
  endWatches(pool, sessionId, "w.kind = 'top3'", []);

export const stopWatch = (pool: DbPool, sessionId: string, watchId: string): Promise<void> =>
  endWatches(pool, sessionId, "w.kind = 'house' AND w.watch_id = $2", [watchId]);

// Also finds a house that was deleted and read again since, under a new id.
export const stopHouse = (pool: DbPool, sessionId: string, houseId: string): Promise<void> =>
  endWatches(
    pool,
    sessionId,
    `w.kind = 'house' AND (w.house_id = $2 OR EXISTS (
       SELECT 1 FROM public.houses h WHERE h.house_id = $2
         AND h.source_id = w.source_id AND h.source_key = w.source_key))`,
    [houseId],
  );

// False when there is no watch to send anything for.
export async function saveSubscription(
  pool: DbPool,
  sessionId: string,
  { endpoint, keys }: Subscription,
): Promise<boolean> {
  let saved = false;
  await change(pool, sessionId, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO public.push_subscriptions (session_id, endpoint, p256dh, auth)
       SELECT $1::uuid, $2, $3, $4
       WHERE EXISTS (SELECT 1 FROM public.watches WHERE session_id = $1::uuid)
       ON CONFLICT (session_id, endpoint) DO UPDATE
         SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()
       RETURNING subscription_id`,
      [sessionId, endpoint, keys.p256dh, keys.auth],
    );
    saved = rows.length > 0;
    await db.query(
      `DELETE FROM public.push_subscriptions WHERE session_id = $1 AND subscription_id NOT IN (
         SELECT subscription_id FROM public.push_subscriptions WHERE session_id = $1
         ORDER BY created_at DESC, subscription_id DESC LIMIT $2)`,
      [sessionId, MAX_BROWSERS],
    );
  });
  return saved;
}
