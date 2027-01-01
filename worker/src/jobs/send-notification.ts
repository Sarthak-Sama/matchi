import type { Mailer } from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { heldEmails, planAllows, plansOn, sendEmail } from "../notify/email.js";
import { pushKeys, pushTo, type Browser, type Delivery } from "../notify/push.js";
import { openedMessage, type Opened } from "../notify/templates.js";
import { defineJob } from "../queue.js";

// Takes the row before anything is sent. Whoever finds it taken leaves it alone, so a job that runs
// again after a crash never sends twice.
const TAKE = `
  UPDATE public.notifications n SET state = 'sending', tried_at = now()
  WHERE n.notification_id = $1 AND n.channel = 'push' AND n.state = 'pending'
    AND n.watch_id IS NOT NULL
    AND n.created_at > now() - interval '1 day'
    AND EXISTS (SELECT 1 FROM public.rooms r WHERE r.room_id = n.room_id AND r.status = 'open')
    AND NOT EXISTS (SELECT 1 FROM public.agent_sessions s WHERE s.id = n.session_id
      AND s.account_id IS NOT NULL AND NOT ${planAllows("s.account_id", "$2")})
  RETURNING n.session_id AS "sessionId", n.notification_id::text AS id, n.name,
    n.monthly_yen AS "monthlyYen",
    (SELECT r.house_id::text FROM public.rooms r WHERE r.room_id = n.room_id) AS "houseId"`;

const setState = (db: Pool, id: string, from: string, to: string): Promise<unknown> =>
  db.query("UPDATE public.notifications SET state = $3 WHERE notification_id = $1 AND state = $2", [
    id,
    from,
    to,
  ]);

/**
 * Sends one recorded piece of news, by push or by email. A worker killed before the row is taken
 * sends it when it is back. One killed after leaves it at "sending" for good: it may have arrived,
 * and missing an alert is better than repeating one. The conversation shows it either way.
 */
export async function sendNews(
  db: Pool,
  id: string,
  {
    send = fetch,
    log = () => {},
    mailer,
    now,
  }: { send?: typeof fetch; log?: (message: string) => void; mailer?: Mailer; now?: Date } = {},
): Promise<void> {
  const { rows: found } = await db.query<{ channel: string }>(
    "SELECT channel FROM public.notifications WHERE notification_id = $1",
    [id],
  );
  if (found[0]?.channel === "email") return sendEmail(db, id, { mailer, ...(now && { now }) });
  const keys = pushKeys();
  // Switched off since it was recorded.
  if (!keys) return void (await setState(db, id, "pending", "page"));
  const { rows } = await db.query<Opened>(TAKE, [id, plansOn()]);
  const news = rows[0];
  // Already taken, or no longer news: the watch ended, the room went, or a day passed.
  if (!news) return void (await setState(db, id, "pending", "page"));

  const { rows: browsers } = await db.query<Browser & { id: string }>(
    `SELECT subscription_id::text AS id, endpoint, p256dh, auth FROM public.push_subscriptions
     WHERE session_id = $1 ORDER BY subscription_id`,
    [news.sessionId],
  );
  const results: Delivery[] = [];
  for (const browser of browsers) {
    const result = await pushTo(browser, openedMessage(news), keys, send);
    results.push(result);
    if (result === "gone") {
      await db.query("DELETE FROM public.push_subscriptions WHERE subscription_id = $1", [
        browser.id,
      ]);
    }
  }
  log(`${results.length} browsers: ${results.join(", ")}`);
  if (results.includes("accepted")) return void (await setState(db, id, "sending", "sent"));
  // Only when it is certain that no browser got it.
  if (results.includes("not_taken") && !results.includes("unknown")) {
    await setState(db, id, "sending", "pending");
    throw new Error("The push service did not take the message");
  }
  await setState(db, id, "sending", "failed");
}

export default defineJob({
  name: "send_notification",
  payload: z.object({ v: z.literal(1), notificationId: z.string() }),
  key: ({ notificationId }) => `notify:${notificationId}`,
  retries: 8,
  // Emails held over the night.
  schedule: {
    cron: "*/10 * * * *",
    payloads: async ({ db }) =>
      (await heldEmails(db)).map((notificationId) => ({ v: 1, notificationId })),
  },
  run: ({ notificationId }, { db, log }) => sendNews(db, notificationId, { log }),
});
