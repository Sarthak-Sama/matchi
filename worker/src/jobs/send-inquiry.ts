// Sends one inquiry its owner approved, to the operator, at most once.
import { createMailer, MailRefused, sendInquiryJob, type Mailer } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { defineJob } from "../queue.js";
import { apiModule } from "../rank.js";

type Settings = object;
interface Inquiries {
  takeInquiry(
    db: Pool,
    id: string,
    settings: Settings,
  ): Promise<{ to: string; replyTo: string; subject: string; body: string } | null>;
  noteSent(db: Pool, id: string): Promise<void>;
  noteRefused(db: Pool, id: string): Promise<void>;
}
interface LegalGate {
  lockSettings(env: NodeJS.ProcessEnv): Settings;
}

/**
 * takeInquiry checks the approval, both locks and the limits, and marks the row before anything goes
 * out. A worker killed after that, or a mail service that gave no clear answer, leaves it at "sending"
 * for good: it may have arrived, and an operator must not get it twice.
 */
export async function sendInquiry(
  db: Pool,
  id: string,
  mailer: Mailer = createMailer(process.env),
): Promise<string> {
  const [{ takeInquiry, noteSent, noteRefused }, { lockSettings }] = await Promise.all([
    apiModule<Inquiries>("homes/inquiries"),
    apiModule<LegalGate>("homes/legal-gate"),
  ]);
  const letter = await takeInquiry(db, id, lockSettings(process.env));
  if (letter === null) return "nothing to send";
  const { to, replyTo, subject, body } = letter;
  try {
    // Nothing here but what the person saw and approved.
    await mailer.send({ to, replyTo, subject, text: body, idempotencyKey: `inquiry-${id}` });
  } catch (error) {
    if (!(error instanceof MailRefused)) return "no clear answer, so it won't be sent again";
    await noteRefused(db, id);
    throw error;
  }
  await noteSent(db, id);
  return "sent";
}

export default defineJob({
  ...sendInquiryJob,
  run: async ({ inquiryId }, { db, log }) => log(await sendInquiry(db, inquiryId)),
});
