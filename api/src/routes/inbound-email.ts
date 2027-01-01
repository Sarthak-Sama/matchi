// Mail that reaches Matchi. The first half receives: it checks that Resend sent the notice and
// hands on who the mail is for. What a mail is used for is up to whoever takes it. The second half is
// the person's own page about their private address.
import { createHmac, timingSafeEqual } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { requireAccount } from "../auth/current-account.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { planOf } from "../homes/entitlements.js";
import {
  closeDoor,
  doorView,
  openDoor,
  type ArrivedMail,
  type MailDoorView,
} from "../homes/mail-door.js";

// ---- Receiving ----

const WEBHOOK_RATE_LIMIT = { max: 2_000, timeWindow: "1 minute" };
// The notice holds names and addresses, never the mail's words.
const NOTICE_BYTES = 256 * 1024;
const CLOCK_SECONDS = 5 * 60;

const Addresses = z.array(z.string()).nullish();
// https://resend.com/docs/webhooks/emails/received
const ReceivedSchema = z.object({
  type: z.literal("email.received"),
  data: z.object({
    email_id: z.uuid(),
    to: Addresses,
    cc: Addresses,
    bcc: Addresses,
    // Whom it was forwarded for: a mail sent on by itself still names its first reader in "to".
    received_for: Addresses,
  }),
});

const header = (request: FastifyRequest, name: string): string => {
  const value = request.headers[name];
  return typeof value === "string" ? value : "";
};

// Svix's scheme, which Resend uses: https://docs.svix.com/receiving/verifying-payloads/how-manual
function isSigned(request: FastifyRequest, body: Buffer, secret: string): boolean {
  const id = header(request, "svix-id");
  const sentAt = header(request, "svix-timestamp");
  if (id === "" || !/^\d{1,12}$/.test(sentAt)) return false;
  if (Math.abs(Date.now() / 1000 - Number(sentAt)) > CLOCK_SECONDS) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64"))
    .update(`${id}.${sentAt}.`)
    .update(body)
    .digest();
  return header(request, "svix-signature")
    .split(" ")
    .some((one) => {
      const given = Buffer.from(one.startsWith("v1,") ? one.slice(3) : "", "base64");
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

function readNotice(body: Buffer): ArrivedMail | null {
  let notice: unknown;
  try {
    notice = JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
  // Other kinds of notice are none of ours.
  const parsed = ReceivedSchema.safeParse(notice);
  if (!parsed.success) return null;
  const { email_id: id, to, cc, bcc, received_for: forwardedFor } = parsed.data.data;
  return { id, to: [to, cc, bcc, forwardedFor].flatMap((list) => list ?? []) };
}

export interface InboundEmailDeps {
  secret: string;
  // Rejects only when the mail could not be noted, and Resend then sends the notice again.
  take(mail: ArrivedMail): Promise<void>;
}

export function registerInboundEmailRoute(app: FastifyInstance, deps: InboundEmailDeps): void {
  void app.register((instance, _opts, done) => {
    // The signature covers the bytes as sent, so they are not read as JSON first.
    instance.removeAllContentTypeParsers();
    instance.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: NOTICE_BYTES },
      (_request, body, next) => next(null, body),
    );
    instance.post(
      "/v1/inbound/email",
      { config: { rateLimit: WEBHOOK_RATE_LIMIT } },
      async (request) => {
        const { body } = request;
        if (!Buffer.isBuffer(body) || !isSigned(request, body, deps.secret)) {
          throw new ApiError(400, "BAD_SIGNATURE", "This message was not signed by Resend");
        }
        const mail = readNotice(body);
        if (mail) await deps.take(mail);
        return { received: true };
      },
    );
    done();
  });
}

// ---- The person's own address ----

export interface MailDoorDeps {
  pool: DbPool;
  domain: string;
}

const CHANGE_RATE_LIMIT = { max: 10, timeWindow: "1 minute" };

export function registerMailDoorRoute(app: FastifyInstance, { pool, domain }: MailDoorDeps): void {
  const path = "/v1/me/maildoor";

  app.get(path, async (request, reply): Promise<MailDoorView> => {
    const { id } = await requireAccount(request);
    void reply.header("cache-control", "no-store");
    return doorView(pool, domain, id);
  });

  // Gives a new address, also to somebody who has one.
  app.post(path, { config: { rateLimit: CHANGE_RATE_LIMIT } }, async (request, reply) => {
    const { id } = await requireAccount(request);
    const plan = await planOf(request);
    if (!plan.homes) {
      throw new ApiError(403, "HOMES_NOT_IN_PLAN", `Home search ${plan.homesNeed}.`);
    }
    await openDoor(pool, id);
    void reply.header("cache-control", "no-store");
    return doorView(pool, domain, id);
  });

  app.delete(path, { config: { rateLimit: CHANGE_RATE_LIMIT } }, async (request, reply) => {
    const { id } = await requireAccount(request);
    await closeDoor(pool, id);
    return reply.status(204).send();
  });
}
