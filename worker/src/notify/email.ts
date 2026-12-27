// Alerts by email, to the verified address of an account that asked for them. Without
// RESEND_API_KEY the mailer writes each one to data/mail instead of sending it.
import { createMailer, type Db, type Mailer } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { askPath, openedMail, type OpenedHome } from "./templates.js";

export interface EmailSettings {
  apiOrigin: string;
  // Null when the site's address is not one exact origin, so there is nothing to link to.
  siteOrigin: string | null;
}

// Nobody is mailed from ten at night to seven in the morning, Tokyo time. What opens then is sent
// at seven, if it is still open.
const QUIET_FROM = 22;
const QUIET_UNTIL = 7;
const TOKYO_MS = 9 * 60 * 60_000;
// Resend remembers an idempotency key for a day, so no try comes later than this.
const NEWS_LASTS = "interval '23 hours'";

export function isQuiet(now: Date): boolean {
  const hour = new Date(now.getTime() + TOKYO_MS).getUTCHours();
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

const originOf = (address: string | undefined): string | null =>
  address !== undefined && /^https?:/.test(address) && URL.canParse(address)
    ? new URL(address).origin
    : null;

/** Null when alerts are switched off, or an unsubscribe link could not be made. */
export function emailSettings(env: NodeJS.ProcessEnv = process.env): EmailSettings | null {
  const apiOrigin = originOf(env.API_BASE_URL);
  if (env.ALERTS_ENABLED !== "1" || apiOrigin === null) return null;
  // One-click unsubscribe must be https where real people get it.
  if (env.NODE_ENV === "production" && !apiOrigin.startsWith("https:")) return null;
  return { apiOrigin, siteOrigin: originOf(env.CORS_ORIGIN) };
}

export const plansOn = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.ACCOUNTS_ENABLED === "1" && env.BILLING_ENABLED === "1";

// The rule of api/src/homes/entitlements.ts: without billing everybody may, and with it an account
// needs home search.
export const planAllows = (account: string, isOn: string): string => `
  (NOT ${isOn}::boolean
   OR NOT EXISTS (SELECT 1 FROM public.legal_clearances WHERE feature = 'billing')
   OR EXISTS (SELECT 1 FROM public.entitlements e WHERE e.account_id = ${account}
     AND e.feature = 'homes' AND (e.until IS NULL OR e.until > now())))`;

// The email row is a copy of the row just written for the conversation. Another advert for a room
// mailed about today is not news.
const INSERT = `
  INSERT INTO public.notifications (session_id, account_id, watch_id, kind, dedupe_key, channel,
    state, room_id, name, url, monthly_yen, opened_at)
  SELECT n.session_id, s.account_id, n.watch_id, n.kind, n.dedupe_key, 'email', 'pending',
    n.room_id, n.name, n.url, n.monthly_yen, n.opened_at
  FROM public.notifications n
  JOIN public.agent_sessions s ON s.id = n.session_id
  JOIN auth.users u ON u.id = s.account_id AND u.email_verified
  JOIN public.alert_preferences p ON p.account_id = u.id AND p.email
  JOIN public.rooms r ON r.room_id = n.room_id
  WHERE n.notification_id = $1 AND ${planAllows("u.id", "$2")}
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications e JOIN public.rooms told USING (room_id)
      WHERE e.account_id = u.id AND e.channel = 'email'
        AND e.created_at > now() - interval '1 day'
        AND coalesce(told.twin_of, told.room_id) = coalesce(r.twin_of, r.room_id))
  ON CONFLICT DO NOTHING RETURNING notification_id::text AS id`;

/** The new email's id, or null when this person gets none. */
export async function recordEmail(db: Db, newsId: string): Promise<string | null> {
  const { rows } = await db.query(INSERT, [newsId, plansOn()]);
  return (rows[0] as { id: string } | undefined)?.id ?? null;
}

// Takes the row, and only if everything that allowed it still holds: it may have waited all night.
const TAKE = `
  UPDATE public.notifications n SET state = 'sending', tried_at = now()
  FROM public.agent_sessions s, auth.users u, public.alert_preferences p, public.rooms r,
    public.houses h, public.listing_sources l
  WHERE n.notification_id = $1 AND n.channel = 'email' AND n.state = 'pending'
    AND n.watch_id IS NOT NULL AND n.created_at > now() - ${NEWS_LASTS}
    AND s.id = n.session_id AND s.account_id = n.account_id
    AND u.id = n.account_id AND u.email_verified
    AND p.account_id = n.account_id AND p.email
    AND r.room_id = n.room_id AND r.status = 'open'
    AND h.house_id = r.house_id AND (h.expires_at IS NULL OR h.expires_at > now())
    AND l.source_id = h.source_id AND l.enabled
    AND ${planAllows("n.account_id", "$2")}
  RETURNING u.email AS "to", p.unsubscribe_token AS token, n.session_id AS "sessionId", n.kind,
    n.name, n.url, n.monthly_yen AS "monthlyYen", r.fees, r.available_from::text AS "availableFrom",
    r.last_seen_at AS "lastSeenAt", r.reported_gone_at IS NOT NULL AS "reportedGone",
    h.house_id::text AS "houseId",
    l.name AS "sourceName", l.kind AS "sourceKind"`;

type Taken = Omit<OpenedHome, "siteUrl" | "unsubscribeUrl" | "now"> & {
  to: string;
  token: string;
  sessionId: string;
  houseId: string;
};

const setState = (db: Pool, id: string, from: string, to: string): Promise<unknown> =>
  db.query(
    `UPDATE public.notifications SET state = $3
     WHERE notification_id = $1 AND channel = 'email' AND state = $2`,
    [id, from, to],
  );

export interface EmailOptions {
  mailer?: Mailer | undefined;
  now?: Date;
}

/**
 * Sends one recorded email. The row is taken before the mail goes out, and a worker killed between
 * the two leaves it at "sending" for good: it may have arrived, and missing an alert is better than
 * repeating one. A mailer that answers with an error is tried again under the same idempotency key.
 */
export async function sendEmail(
  db: Pool,
  id: string,
  { mailer, now = new Date() }: EmailOptions = {},
): Promise<void> {
  const settings = emailSettings();
  // Switched off since it was recorded.
  if (!settings) return void (await setState(db, id, "pending", "failed"));
  // Left for the schedule, which only takes rows never tried.
  if (isQuiet(now)) {
    await db.query(
      `UPDATE public.notifications SET tried_at = NULL
       WHERE notification_id = $1 AND channel = 'email' AND state = 'pending'`,
      [id],
    );
    return;
  }
  const transport = mailer ?? createMailer(process.env);
  const { rows } = await db.query<Taken>(TAKE, [id, plansOn()]);
  const news = rows[0];
  // Already taken, or no longer to be sent.
  if (!news) return void (await setState(db, id, "pending", "failed"));

  const { to, token, sessionId, houseId, ...home } = news;
  const unsubscribeUrl = `${settings.apiOrigin}/v1/email-alerts/unsubscribe/${token}`;
  const siteUrl = settings.siteOrigin && `${settings.siteOrigin}${askPath({ sessionId, houseId })}`;
  try {
    await transport.send({
      to,
      ...openedMail({ ...home, siteUrl, unsubscribeUrl, now }),
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      idempotencyKey: `alert-${id}`,
    });
  } catch (error) {
    await setState(db, id, "sending", "pending");
    throw error;
  }
  await setState(db, id, "sending", "sent");
}

/** The emails that waited for the night to end. */
export async function heldEmails(db: Pool, now = new Date()): Promise<string[]> {
  if (!emailSettings() || isQuiet(now)) return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT notification_id::text AS id FROM public.notifications
     WHERE channel = 'email' AND state = 'pending' AND tried_at IS NULL
       AND created_at > now() - ${NEWS_LASTS}
     ORDER BY notification_id`,
  );
  return rows.map((row) => row.id);
}
