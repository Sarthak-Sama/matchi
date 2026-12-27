// Inquiries sent through Matchi: draft -> approved -> sending -> sent -> replied. Only the signed-in
// owner approves, and only the exact words and address they were shown. The worker's send-inquiry and
// read-reply jobs use the second half of this file.
import { createHash, randomBytes } from "node:crypto";

import type { InquiryProblem, InquiryReply, InquiryState, InquiryView } from "@tokyo/shared";
import { enqueue, inTransaction, readReplyJob, sendInquiryJob } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";
import { omit } from "../lib/omit.js";
import { maySend, openLocks, type LockSettings } from "./legal-gate.js";
import type { ArrivedMail } from "./mail-door.js";

const ACCOUNT_LIMIT = 5;
const OPERATOR_LIMIT = 10;
const REPLIES_A_DAY = 20;
const TOKEN_BYTES = 20;

interface Letter {
  to: string;
  replyTo: string;
  subject: string;
  body: string;
}

export const fingerprintOf = ({ to, replyTo, subject, body }: Letter): string =>
  createHash("sha256")
    .update(JSON.stringify([to, replyTo, subject, body]))
    .digest("hex");

// Nothing invisible, so what is approved is all there is.
export const plainText = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{C}\n]/gu, "")
    .trim();
export const plainLine = (text: string): string => plainText(text).replace(/\s+/g, " ");

// ---- Who it goes to ----

export interface Recipient {
  address: string;
  foundOn: string;
}

const hostOf = (column: string): string =>
  `lower(substring(${column} from '^https?://(?:www\\.)?([^/:?#]+)'))`;

// Only an address stated on the site of the operator who rents this home out. A portal's own
// address is nobody's who could answer, and an invented home's can't be real.
const RECIPIENT_SQL = `
  SELECT c.email AS address, c.found_on AS "foundOn"
  FROM public.houses h JOIN public.listing_sources s USING (source_id)
  JOIN public.operator_contacts c USING (source_id)
  WHERE h.house_id = $1::bigint AND (h.expires_at IS NULL OR h.expires_at > now()) AND s.enabled
    AND (s.kind IN ('owner', 'agent') OR (s.kind = 'sample' AND c.email LIKE '%.invalid'))
    AND ${hostOf("c.found_on")} = ${hostOf("s.url")}`;

export async function recipientFor(db: DbPool, houseId: string | null): Promise<Recipient | null> {
  if (houseId === null || !/^\d{1,18}$/.test(houseId)) return null;
  const [found = null] = await rowsOf<Recipient>(db, RECIPIENT_SQL, [houseId]);
  return found;
}

// ---- What the person sees ----

interface InquiryRow extends Letter {
  id: string;
  sessionId: string | null;
  houseId: string | null;
  homeName: string;
  state: InquiryState;
  problem: InquiryProblem | null;
  foundOn: string;
  approvalHash: string | null;
  createdAt: Date;
  approvedAt: Date | null;
  sentAt: Date | null;
}

const COLUMNS = `
  inquiry_id AS id, session_id AS "sessionId", house_id::text AS "houseId",
  home_name AS "homeName", state, problem, to_address AS "to", to_found_on AS "foundOn",
  reply_to AS "replyTo", subject, body, approval_hash AS "approvalHash",
  created_at AS "createdAt", approved_at AS "approvedAt", sent_at AS "sentAt"`;

type ReplyRow = Omit<InquiryReply, "receivedAt"> & { inquiryId: string; receivedAt: Date };

const REPLIES_SQL = `
  SELECT inquiry_id AS "inquiryId", mail_id AS id, from_address AS "from",
    from_operator AS "fromOperator", subject, body AS text, received_at AS "receivedAt", facts
  FROM public.inquiry_messages WHERE inquiry_id = ANY($1::uuid[]) AND state = 'read'
  ORDER BY received_at, mail_id`;

export async function listInquiries(
  pool: DbPool,
  accountId: string,
  only: { id?: string; houseId?: string } = {},
): Promise<Omit<InquiryView, "from">[]> {
  const rows = await rowsOf<InquiryRow>(
    pool,
    `SELECT ${COLUMNS} FROM public.inquiries
     WHERE account_id = $1::uuid AND ($2::uuid IS NULL OR inquiry_id = $2::uuid)
       AND ($3::text IS NULL OR house_id::text = $3::text)
     ORDER BY created_at DESC, inquiry_id`,
    [accountId, only.id ?? null, only.houseId ?? null],
  );
  if (rows.length === 0) return [];
  const replies = await rowsOf<ReplyRow>(pool, REPLIES_SQL, [rows.map((row) => row.id)]);
  return rows.map((row) => {
    const { to, foundOn, createdAt, approvedAt, sentAt } = row;
    return {
      ...omit(row, ["foundOn", "approvalHash"]),
      to: { address: to, foundOn },
      fingerprint: fingerprintOf(row),
      createdAt: createdAt.toISOString(),
      approvedAt: approvedAt?.toISOString() ?? null,
      sentAt: sentAt?.toISOString() ?? null,
      replies: replies
        .filter((reply) => reply.inquiryId === row.id)
        .map((reply) => ({
          ...omit(reply, ["inquiryId"]),
          receivedAt: reply.receivedAt.toISOString(),
        })),
    };
  });
}

// ---- Writing and approving ----

export interface NewInquiry {
  accountId: string;
  sessionId: string;
  houseId: string;
  homeName: string;
  recipient: Recipient;
  subject: string;
  body: string;
}

// One inquiry for a home. A second one leaves the first as it is.
export async function createInquiry(
  pool: DbPool,
  domain: string,
  { accountId, sessionId, houseId, homeName, recipient, subject, body }: NewInquiry,
): Promise<void> {
  await pool.query(
    `INSERT INTO public.inquiries (account_id, session_id, house_id, home_name, to_address,
       to_found_on, reply_to, subject, body)
     VALUES ($1::uuid, $2::uuid, $3::bigint, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (account_id, house_id) DO NOTHING`,
    [
      accountId,
      sessionId,
      houseId,
      homeName,
      recipient.address,
      recipient.foundOn,
      `${randomBytes(TOKEN_BYTES).toString("hex")}@${domain}`,
      plainLine(subject),
      plainText(body),
    ],
  );
}

const BACK_TO_DRAFT = "state = 'draft', approval_hash = NULL, approved_at = NULL";

export interface Owned {
  id: string;
  accountId: string;
}

/** False once it may have gone out. */
export async function editInquiry(
  pool: DbPool,
  { id, accountId }: Owned,
  { subject, body }: Pick<Letter, "subject" | "body">,
): Promise<boolean> {
  const rows = await rowsOf(
    pool,
    `UPDATE public.inquiries SET subject = $3, body = $4, problem = NULL, ${BACK_TO_DRAFT}
     WHERE inquiry_id = $1::uuid AND account_id = $2::uuid AND state IN ('draft', 'approved')
     RETURNING 1`,
    [id, accountId, subject, body],
  );
  return rows.length > 0;
}

/** False once it may have gone out: what was sent stays, so that it counts and is not sent again. */
export async function discardInquiry(pool: DbPool, { id, accountId }: Owned): Promise<boolean> {
  const rows = await rowsOf(
    pool,
    `DELETE FROM public.inquiries
     WHERE inquiry_id = $1::uuid AND account_id = $2::uuid AND state IN ('draft', 'approved')
     RETURNING 1`,
    [id, accountId],
  );
  return rows.length > 0;
}

// Those waiting to go out count too when asking, so that nobody approves more than can be sent.
async function isOverLimit(
  db: DbPool,
  { id, accountId, to }: Owned & Pick<Letter, "to">,
  withWaiting: boolean,
): Promise<boolean> {
  const [row] = await rowsOf<{ mine: number; theirs: number }>(
    db,
    `SELECT (count(*) FILTER (WHERE account_id = $2::uuid))::int AS mine,
       (count(*) FILTER (WHERE lower(to_address) = lower($3)))::int AS theirs
     FROM public.inquiries
     WHERE inquiry_id <> $1::uuid
       AND ((state IN ('sending', 'sent', 'replied') AND tried_at > now() - interval '1 day')
         OR ($4 AND state = 'approved'))`,
    [id, accountId, to, withWaiting],
  );
  return row!.mine >= ACCOUNT_LIMIT || row!.theirs >= OPERATOR_LIMIT;
}

export type Approval = "approved" | "changed" | "gone_out" | "no_recipient" | "daily_limit";

/** Approves what has this fingerprint, and hands it to the worker in the same transaction. */
export async function approveInquiry(
  pool: DbPool,
  { id, accountId }: Owned,
  fingerprint: string,
): Promise<Approval> {
  return inTransaction(homeDb(pool), async (db) => {
    const [row] = await rowsOf<InquiryRow>(
      db,
      `SELECT ${COLUMNS} FROM public.inquiries
       WHERE inquiry_id = $1::uuid AND account_id = $2::uuid FOR UPDATE`,
      [id, accountId],
    );
    if (row === undefined || !["draft", "approved"].includes(row.state)) return "gone_out";
    const recipient = await recipientFor(db, row.houseId);
    if (recipient === null) return "no_recipient";
    if (recipient.address !== row.to) {
      await db.query(
        `UPDATE public.inquiries SET to_address = $2, to_found_on = $3, ${BACK_TO_DRAFT}
         WHERE inquiry_id = $1::uuid`,
        [id, recipient.address, recipient.foundOn],
      );
      return "changed";
    }
    if (fingerprintOf(row) !== fingerprint) return "changed";
    if (await isOverLimit(db, { id, accountId, to: row.to }, true)) return "daily_limit";
    await db.query(
      `UPDATE public.inquiries
       SET state = 'approved', approval_hash = $2, approved_at = now(), problem = NULL
       WHERE inquiry_id = $1::uuid`,
      [id, fingerprint],
    );
    await enqueue(db, sendInquiryJob, { v: 1, inquiryId: id });
    return "approved";
  });
}

// ---- For the worker: sending ----

type Approved = InquiryRow & { accountId: string; isFresh: boolean };

async function problemWith(
  db: DbPool,
  row: Approved,
  settings: LockSettings,
): Promise<InquiryProblem | null> {
  if (!maySend(await openLocks(db, settings))) return "switched_off";
  if (!row.isFresh) return "approval_expired";
  if (fingerprintOf(row) !== row.approvalHash) return "changed";
  if ((await recipientFor(db, row.houseId))?.address !== row.to) return "recipient_changed";
  return (await isOverLimit(db, row, false)) ? "daily_limit" : null;
}

/**
 * Takes an approved inquiry, if everything that allowed it still holds. From here on it counts as
 * sent: whoever finds it taken leaves it alone. Null when there is nothing to send.
 */
export async function takeInquiry(
  pool: DbPool,
  id: string,
  settings: LockSettings,
): Promise<Letter | null> {
  return inTransaction(homeDb(pool), async (db) => {
    // One at a time, so that two can't both be the last under a limit.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('matchi-send-inquiry'))");
    const [row] = await rowsOf<Approved>(
      db,
      `SELECT ${COLUMNS}, account_id AS "accountId",
         approved_at > now() - interval '1 day' AS "isFresh"
       FROM public.inquiries WHERE inquiry_id = $1::uuid AND state = 'approved' FOR UPDATE`,
      [id],
    );
    if (row === undefined) return null;
    const problem = await problemWith(db, row, settings);
    if (problem !== null) {
      await db.query(
        `UPDATE public.inquiries SET problem = $2, ${BACK_TO_DRAFT} WHERE inquiry_id = $1::uuid`,
        [id, problem],
      );
      return null;
    }
    await db.query(
      `UPDATE public.inquiries SET state = 'sending', tried_at = now(), problem = NULL
       WHERE inquiry_id = $1::uuid`,
      [id],
    );
    const { to, replyTo, subject, body } = row;
    return { to, replyTo, subject, body };
  });
}

// An answer can come before this is noted.
export async function noteSent(pool: DbPool, id: string): Promise<void> {
  await pool.query(
    `UPDATE public.inquiries
     SET sent_at = now(), state = CASE state WHEN 'sending' THEN 'sent' ELSE state END
     WHERE inquiry_id = $1::uuid AND state IN ('sending', 'replied')`,
    [id],
  );
}

// Only when it is certain that nothing went out.
export async function noteRefused(pool: DbPool, id: string): Promise<void> {
  await pool.query(
    `UPDATE public.inquiries SET state = 'approved', problem = 'mail_refused', tried_at = NULL
     WHERE inquiry_id = $1::uuid AND state = 'sending'`,
    [id],
  );
}

// ---- Replies ----

// Notes that a mail reached a reply address, for the worker to read. Tells its caller nothing about
// whether the address exists.
export async function noteReply(
  pool: DbPool,
  settings: LockSettings,
  mail: ArrivedMail,
): Promise<void> {
  if (!(await openLocks(pool, settings)).reply_reading) return;
  await inTransaction(homeDb(pool), async (db) => {
    const noted = await rowsOf<{ inquiryId: string }>(
      db,
      `INSERT INTO public.inquiry_messages (mail_id, inquiry_id)
       SELECT $1, i.inquiry_id FROM public.inquiries i
       WHERE i.reply_to = ANY($2::text[]) AND i.state IN ('sending', 'sent', 'replied')
         AND (SELECT count(*) FROM public.inquiry_messages m WHERE m.inquiry_id = i.inquiry_id
              AND m.received_at > now() - interval '1 day') < ${String(REPLIES_A_DAY)}
       ON CONFLICT DO NOTHING RETURNING inquiry_id AS "inquiryId"`,
      [mail.id, mail.to.map((address) => address.toLowerCase())],
    );
    for (const { inquiryId } of noted) {
      await enqueue(db, readReplyJob, { v: 1, mailId: mail.id, inquiryId });
    }
  });
}
