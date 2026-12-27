import { MAX_ALERTS_A_DAY } from "@tokyo/shared";
import { enqueue, inTransaction } from "@tokyo/shared/server";
import type { Pool } from "pg";

import sendNotification from "../jobs/send-notification.js";
import { emailSettings, recordEmail } from "./email.js";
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

// A person is their account's conversations. Without one, a person is a conversation, and every
// other one alerted in the same browser. An opening told by push and by email counts once.
const TALLY = `
  WITH person AS (
    SELECT $1::uuid AS session_id
    UNION SELECT other.session_id FROM public.push_subscriptions mine
    JOIN public.push_subscriptions other USING (endpoint) WHERE mine.session_id = $1::uuid
    UNION SELECT theirs.id FROM public.agent_sessions mine
    JOIN public.agent_sessions theirs USING (account_id) WHERE mine.id = $1::uuid)
  SELECT count(DISTINCT n.dedupe_key) FILTER (WHERE n.dedupe_key <> $2) < $3 AS "underCap",
    coalesce(bool_or(n.channel = 'push' AND n.dedupe_key = $2), false) AS pushed,
    EXISTS (SELECT 1 FROM public.push_subscriptions WHERE session_id = $1::uuid) AS browser
  FROM public.notifications n JOIN person USING (session_id)
  WHERE n.channel <> 'page' AND n.state <> 'failed'
    AND (n.created_at > now() - interval '1 day' OR n.dedupe_key = $2)`;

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
 * Writes the news down and adds the jobs that send it, all or nothing. Null when this conversation
 * was told before. News past the daily limit, or with nowhere to send it, waits in the
 * conversation. The answer says what became of the push; an email is one more row beside it.
 */
export async function recordNews(db: Pool, news: News): Promise<"push" | "page" | null> {
  const { sessionId, watchId, kind, dedupeKey, roomId, openedAt } = news;
  return inTransaction(db, async (client) => {
    const { rows: counted } = await client.query(TALLY, [sessionId, dedupeKey, MAX_ALERTS_A_DAY]);
    const { underCap, pushed, browser } = counted[0] as Record<string, boolean>;
    const channel = pushKeys() && browser && underCap && !pushed ? "push" : "page";
    const values = [sessionId, watchId, kind, dedupeKey, channel, roomId, openedAt];
    const { rows } = await client.query(INSERT, values);
    const row = rows[0] as { id: string } | undefined;
    if (!row) return null;
    if (channel === "push")
      await enqueue(client, sendNotification, { v: 1, notificationId: row.id });
    const emailId = underCap && emailSettings() ? await recordEmail(client, row.id) : null;
    if (emailId !== null)
      await enqueue(client, sendNotification, { v: 1, notificationId: emailId });
    return channel;
  });
}
