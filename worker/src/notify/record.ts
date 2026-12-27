import { MAX_ALERTS_A_DAY } from "@tokyo/shared";
import { enqueue, inTransaction } from "@tokyo/shared/server";
import type { Pool } from "pg";

import sendNotification from "../jobs/send-notification.js";
import { pushKeys } from "./push.js";

export interface News {
  sessionId: string;
  watchId: string;
  kind: "house" | "top3";
  // The same news always has the same key.
  dedupeKey: string;
  roomId: string;
  openedAt: string;
}

// A person without an account is a conversation, and every other one alerted in the same browser.
const MAY_PUSH = `
  WITH person AS (
    SELECT $1::uuid AS session_id
    UNION SELECT other.session_id FROM public.push_subscriptions mine
    JOIN public.push_subscriptions other USING (endpoint) WHERE mine.session_id = $1::uuid)
  SELECT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE session_id = $1::uuid)
    AND (SELECT count(*) < $3 AND NOT coalesce(bool_or(n.dedupe_key = $2), false)
         FROM public.notifications n JOIN person USING (session_id)
         WHERE n.channel = 'push' AND n.state <> 'failed'
           AND (n.created_at > now() - interval '1 day' OR n.dedupe_key = $2)
        ) AS may`;

const INSERT = `
  INSERT INTO public.notifications
    (session_id, watch_id, kind, dedupe_key, channel, state, room_id, name, url, monthly_yen, opened_at)
  SELECT $1, $2, $3, $4, $5, CASE WHEN $5 = 'push' THEN 'pending' ELSE 'page' END, r.room_id,
    CASE WHEN h.expires_at IS NULL THEN coalesce(nullif(h.name_en, ''), nullif(h.name_ja, '')) END,
    h.url, r.rent_yen + coalesce(r.monthly_known_yen, 0), $7
  FROM public.rooms r JOIN public.houses h USING (house_id)
  WHERE r.room_id = $6
    AND NOT EXISTS (SELECT 1 FROM public.notifications n
                    WHERE n.session_id = $1 AND n.dedupe_key = $4)
  ON CONFLICT DO NOTHING RETURNING notification_id::text AS id`;

/**
 * Writes the news down and adds the job that sends it, both or neither. Null when this person was
 * told before. News past the daily limit, or with no browser to send to, waits in the conversation.
 */
export async function recordNews(db: Pool, news: News): Promise<"push" | "page" | null> {
  const { sessionId, watchId, kind, dedupeKey, roomId, openedAt } = news;
  return inTransaction(db, async (client) => {
    let channel: "push" | "page" = "page";
    if (pushKeys()) {
      const { rows } = await client.query(MAY_PUSH, [sessionId, dedupeKey, MAX_ALERTS_A_DAY]);
      if ((rows[0] as { may: boolean }).may) channel = "push";
    }
    const values = [sessionId, watchId, kind, dedupeKey, channel, roomId, openedAt];
    const { rows } = await client.query(INSERT, values);
    const row = rows[0] as { id: string } | undefined;
    if (!row) return null;
    if (channel === "push")
      await enqueue(client, sendNotification, { v: 1, notificationId: row.id });
    return channel;
  });
}
