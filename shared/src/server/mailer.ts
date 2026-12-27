import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  // The same key within 24 hours sends one email, however often it is tried.
  idempotencyKey?: string;
}

// Rejects when the mail was not accepted, with a message safe to log: it never holds the address,
// the words or the key.
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

// The service said no, so it is certain that nothing was sent. After any other error it may have been.
export class MailRefused extends Error {}

export interface MailSettings {
  RESEND_API_KEY?: string | undefined;
  MAIL_FROM?: string | undefined;
  NODE_ENV?: string | undefined;
}

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

// data/mail at the top of the repository, which git ignores.
export const LOCAL_MAIL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../data/mail",
);

function resendMailer(apiKey: string, from: string): Mailer {
  return {
    async send({ idempotencyKey, replyTo, ...mail }) {
      const response = await fetch(RESEND_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          ...(idempotencyKey !== undefined && { "idempotency-key": idempotencyKey }),
        },
        body: JSON.stringify({
          from,
          ...mail,
          ...(replyTo !== undefined && { reply_to: replyTo }),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.ok) return;
      const message = `The mail service answered ${String(response.status)}`;
      // 409: a mail with the same key is already on its way.
      const isRefusal = response.status >= 400 && response.status < 500;
      throw isRefusal && ![408, 409].includes(response.status)
        ? new MailRefused(message)
        : new Error(message);
    },
  };
}

const fileNameFor = (key: string | undefined): string =>
  key === undefined
    ? `${String(Date.now())}-${randomUUID()}.json`
    : `${createHash("sha256").update(key).digest("hex")}.json`;

// Writes each email to a file only this computer's user can read, instead of sending it.
export function localMailer(dir: string = LOCAL_MAIL_DIR): Mailer {
  return {
    async send(mail) {
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, fileNameFor(mail.idempotencyKey));
      try {
        await writeFile(file, `${JSON.stringify(mail, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    },
  };
}

export function createMailer(settings: MailSettings): Mailer {
  const { RESEND_API_KEY: apiKey, MAIL_FROM: from } = settings;
  if (apiKey) {
    if (!from) throw new Error("MAIL_FROM is required with RESEND_API_KEY");
    return resendMailer(apiKey, from);
  }
  if (settings.NODE_ENV === "production") {
    throw new Error("RESEND_API_KEY is required to send mail in production");
  }
  return localMailer();
}
