// Reads a mail that reached an inquiry's private reply address. Everything in it was written by
// someone else: it is kept as plain text for the person, no link in it is opened, and no model sees it.
import { pageTreeFromHtml, readReplyJob } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { defineJob } from "../queue.js";
import { apiModule } from "../rank.js";
import { readReplyText } from "../understand/reply.js";
import {
  MAX_WORDS,
  oneLine,
  senderOf,
  storeFromEnv,
  visible,
  wordsOf,
  type MailStore,
  type ReceivedMail,
} from "./read-alert-mail.js";

const MAX_TEXT = 20_000;

interface LegalGate {
  lockSettings(env: NodeJS.ProcessEnv): object;
  openLocks(db: Pool, settings: object): Promise<{ reply_reading: boolean }>;
}

interface Waiting {
  to: string;
  foundOn: string;
  body: string;
  receivedAt: Date;
}

export interface ReplyMail {
  mailId: string;
  inquiryId: string;
}

// The very address the inquiry went to, or anyone at the operator's own site. The mail service must
// also have found the mail signed by the domain it says it's from.
function isFromOperator(mail: ReceivedMail, { to, foundOn }: Waiting): boolean {
  const sender = senderOf(mail.from);
  if (sender === null || mail.authentication?.dkim !== "pass") return false;
  const site = new URL(foundOn).hostname.replace(/^www\./, "");
  const { address, domain } = sender;
  return address === to.toLowerCase() || domain === site || site.endsWith(`.${domain}`);
}

function textOf({ text, html }: ReceivedMail): string | null {
  if ((text?.length ?? 0) > MAX_WORDS || (html?.length ?? 0) > MAX_WORDS) return null;
  const words = text?.trim() ? text : html ? wordsOf(pageTreeFromHtml(html)) : "";
  return visible(words).trim().slice(0, MAX_TEXT);
}

/** A second run finds the row read and adds nothing. While a lock is shut, the mail waits a week. */
export async function readReply(
  db: Pool,
  { mailId, inquiryId }: ReplyMail,
  store: MailStore = storeFromEnv(),
): Promise<string> {
  const { lockSettings, openLocks } = await apiModule<LegalGate>("homes/legal-gate");
  if (!(await openLocks(db, lockSettings(process.env))).reply_reading) return "switched off";
  const { rows } = await db.query<Waiting>(
    `SELECT i.to_address AS "to", i.to_found_on AS "foundOn", i.body, m.received_at AS "receivedAt"
     FROM public.inquiry_messages m JOIN public.inquiries i USING (inquiry_id)
     WHERE m.mail_id = $1 AND m.inquiry_id = $2::uuid AND m.state = 'waiting'`,
    [mailId, inquiryId],
  );
  const inquiry = rows[0];
  if (inquiry === undefined) return "already read";
  const mail = await store.fetch(mailId);
  const text = mail && textOf(mail);
  if (!mail || text === null) {
    await db.query(
      `UPDATE public.inquiry_messages SET state = 'dropped'
       WHERE mail_id = $1 AND inquiry_id = $2::uuid AND state = 'waiting'`,
      [mailId, inquiryId],
    );
    return "dropped";
  }
  const fromOperator = isFromOperator(mail, inquiry);
  const facts = fromOperator
    ? readReplyText(text, { ours: inquiry.body, receivedAt: inquiry.receivedAt })
    : [];
  await db.query(
    `WITH read AS (
       UPDATE public.inquiry_messages SET state = 'read', from_address = $3, from_operator = $4,
         subject = $5, body = $6, facts = $7::jsonb
       WHERE mail_id = $1 AND inquiry_id = $2::uuid AND state = 'waiting' RETURNING inquiry_id)
     UPDATE public.inquiries i SET state = 'replied'
     FROM read WHERE i.inquiry_id = read.inquiry_id AND i.state IN ('sending', 'sent')`,
    [
      mailId,
      inquiryId,
      oneLine(senderOf(mail.from)?.address ?? mail.from, 200),
      fromOperator,
      oneLine(mail.subject ?? "", 200),
      text,
      JSON.stringify(facts),
    ],
  );
  await store.remove(mailId);
  return `${String(facts.length)} facts`;
}

async function stillWaiting(db: Pool): Promise<ReplyMail[]> {
  await db.query(
    `UPDATE public.inquiry_messages SET state = 'dropped'
     WHERE state = 'waiting' AND received_at < now() - interval '7 days'`,
  );
  const { rows } = await db.query<ReplyMail>(
    `SELECT mail_id AS "mailId", inquiry_id AS "inquiryId" FROM public.inquiry_messages
     WHERE state = 'waiting' AND received_at < now() - interval '30 minutes'
     ORDER BY received_at LIMIT 200`,
  );
  return rows;
}

export default defineJob({
  ...readReplyJob,
  schedule: {
    cron: "47 * * * *",
    payloads: async ({ db }) => (await stillWaiting(db)).map((mail) => ({ v: 1, ...mail })),
  },
  run: async ({ mailId, inquiryId }, { db, log }) =>
    log(await readReply(db, { mailId, inquiryId })),
});
