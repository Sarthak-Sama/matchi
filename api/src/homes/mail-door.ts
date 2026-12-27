// The mail door: a private address where listing sites send a person their own new-listing emails.
// This side makes the address and notes what arrives. worker/src/jobs/read-alert-mail.ts reads it.
import { randomBytes } from "node:crypto";

import { enqueue, inTransaction, readAlertMailJob } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";

export interface DoorMessage {
  from: string;
  subject: string;
  text: string;
  links: string[];
  receivedAt: string;
}

export interface MailDoorView {
  // Null until the person asks for one.
  address: string | null;
  // Confirmations waiting for the person, newest first. Words from outside: shown as plain text.
  messages: DoorMessage[];
  // Mails from listing sites that were read, newest first.
  read: { site: string; homes: number; receivedAt: string }[];
}

// What the receiving route knows about a mail: never its words.
export interface ArrivedMail {
  id: string;
  to: readonly string[];
}

const TOKEN_BYTES = 20;
const TOKEN = /^[0-9a-f]{40}$/;
const MAILS_A_DAY = 40;
const SHOWN = 10;

const VIEW_SQL = `
  SELECT m.site, m.homes, m.message, m.received_at AS "receivedAt"
  FROM public.mail_door_mails m
  WHERE m.account_id = $1::uuid AND m.state = 'read' AND m.received_at > now() - interval '7 days'
  ORDER BY m.received_at DESC, m.mail_id LIMIT 200`;

interface MailRow {
  site: string | null;
  homes: number;
  message: Omit<DoorMessage, "receivedAt"> | null;
  receivedAt: Date;
}

export async function doorView(
  pool: DbPool,
  domain: string,
  accountId: string,
): Promise<MailDoorView> {
  const [[door], mails] = await Promise.all([
    rowsOf<{ token: string }>(
      pool,
      `SELECT token FROM public.mail_doors
       WHERE account_id = $1::uuid AND (until IS NULL OR until > now())`,
      [accountId],
    ),
    rowsOf<MailRow>(pool, VIEW_SQL, [accountId]),
  ]);
  return {
    address: door ? `${door.token}@${domain}` : null,
    messages: mails
      .flatMap(({ message, receivedAt }) =>
        message ? [{ ...message, receivedAt: receivedAt.toISOString() }] : [],
      )
      .slice(0, SHOWN),
    read: mails
      .flatMap(({ site, homes, receivedAt }) =>
        site === null ? [] : [{ site, homes, receivedAt: receivedAt.toISOString() }],
      )
      .slice(0, SHOWN),
  };
}

// Opens a door, or replaces it: the old address stops working at once.
export async function openDoor(pool: DbPool, accountId: string): Promise<void> {
  await inTransaction(homeDb(pool), async (db) => {
    await db.query("SELECT 1 FROM auth.users WHERE id = $1::uuid FOR UPDATE", [accountId]);
    await closeDoor(db, accountId);
    await db.query("INSERT INTO public.mail_doors (token, account_id) VALUES ($1, $2::uuid)", [
      randomBytes(TOKEN_BYTES).toString("hex"),
      accountId,
    ]);
  });
}

// Homes already added stay in their conversation.
export async function closeDoor(db: DbPool, accountId: string): Promise<void> {
  await db.query("DELETE FROM public.mail_doors WHERE account_id = $1::uuid", [accountId]);
}

function tokensIn(addresses: readonly string[], domain: string): string[] {
  const tokens = addresses.flatMap((address) => {
    const at = address.lastIndexOf("@");
    const isOurs = address.slice(at + 1).toLowerCase() === domain;
    const token = address.slice(0, at).toLowerCase();
    return at > 0 && isOurs && TOKEN.test(token) ? [token] : [];
  });
  return [...new Set(tokens)];
}

// A repeat finds its row and adds nothing. Past the day's limit a mail is dropped unread.
const NOTE_SQL = `
  INSERT INTO public.mail_door_mails (mail_id, account_id, token)
  SELECT $1, d.account_id, d.token FROM public.mail_doors d
  WHERE d.token = ANY($2::text[]) AND (d.until IS NULL OR d.until > now())
    AND (SELECT count(*) FROM public.mail_door_mails m
         WHERE m.account_id = d.account_id AND m.received_at > now() - interval '1 day')
        < ${String(MAILS_A_DAY)}
  ON CONFLICT DO NOTHING RETURNING account_id AS "accountId"`;

// Tells its caller nothing about whether the address exists.
export async function noteMail(pool: DbPool, domain: string, mail: ArrivedMail): Promise<void> {
  const tokens = tokensIn(mail.to, domain);
  await inTransaction(homeDb(pool), async (db) => {
    const noted = await rowsOf<{ accountId: string }>(db, NOTE_SQL, [mail.id, tokens]);
    for (const { accountId } of noted) {
      await enqueue(db, readAlertMailJob, { v: 1, mailId: mail.id, accountId });
    }
  });
}
