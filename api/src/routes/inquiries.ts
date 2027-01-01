// The person's own inquiries: written here, changed, approved, and followed. The chat model has no
// way to any of this. Whose an inquiry is comes first, then whether both locks are open.
import type { InquiriesView, InquiryView } from "@tokyo/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { requireSession } from "../agent/session-guard.js";
import { tidyName } from "../agent/tool-format-homes.js";
import { requireAccount } from "../auth/current-account.js";
import type { Config } from "../config.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { homesFor } from "../homes/entitlements.js";
import {
  approveInquiry,
  createInquiry,
  discardInquiry,
  editInquiry,
  listInquiries,
  plainLine,
  plainText,
  recipientFor,
  type Approval,
  type Owned,
} from "../homes/inquiries.js";
import { maySend, openLocks, type LockSettings } from "../homes/legal-gate.js";
import { parseOrThrow } from "./lib/validation.js";

export interface InquiriesDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  config: LockSettings & Pick<Config, "MAIL_DOOR_DOMAIN" | "MAIL_FROM">;
}

const CHANGE = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

const NewSchema = z.object({
  sessionId: z.string().min(1).max(100),
  houseId: z.string().min(1).max(100),
  language: z.enum(["ja", "en"]).default("ja"),
});
const EditSchema = z.object({
  subject: z.string().max(200).transform(plainLine).pipe(z.string().min(1)),
  body: z.string().max(5000).transform(plainText).pipe(z.string().min(1)),
});
const ApproveSchema = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/) });
const ListSchema = z.object({ houseId: z.string().max(100).optional() });

const inquiryNotFound = (): ApiError =>
  new ApiError(404, "INQUIRY_NOT_FOUND", "There is no such inquiry.");
const goneOut = (): ApiError =>
  new ApiError(409, "INQUIRY_GONE_OUT", "This message has gone out, so it can't be changed.");
const noRecipient = (): ApiError =>
  new ApiError(
    409,
    "NO_RECIPIENT",
    "This operator's own site gives no address for inquiries, so Matchi can't send this one.",
  );

const REFUSALS: Record<Exclude<Approval, "approved">, () => ApiError> = {
  changed: () =>
    new ApiError(409, "INQUIRY_CHANGED", "This message has changed. Read it again before sending."),
  gone_out: goneOut,
  no_recipient: noRecipient,
  daily_limit: () =>
    new ApiError(429, "INQUIRY_LIMIT", "No more messages can go out today. Try again tomorrow."),
};

const subjectOf = (language: "ja" | "en", name: string): string =>
  language === "ja" ? `物件のお問い合わせ：${name}` : `Question about ${name}`;

export function registerInquiriesRoute(app: FastifyInstance, deps: InquiriesDeps): void {
  const { getRuntime, pool, config } = deps;
  const path = "/v1/me/inquiries";

  async function requireOpen(): Promise<string> {
    const { MAIL_DOOR_DOMAIN: domain } = config;
    if (domain === undefined || !maySend(await openLocks(pool, config))) {
      throw new ApiError(403, "INQUIRIES_OFF", "Matchi doesn't send messages to operators yet.");
    }
    return domain;
  }

  // Somebody else's inquiry gets the same answer as one that never was.
  async function requireOwn(request: FastifyRequest): Promise<Owned> {
    const account = await requireAccount(request);
    const { id } = request.params as { id: string };
    if (!z.uuid().safeParse(id).success) throw inquiryNotFound();
    const [found] = await listInquiries(pool, account.id, { id });
    if (found === undefined) throw inquiryNotFound();
    return { id, accountId: account.id };
  }

  const viewsOf = async (
    accountId: string,
    only: { id?: string; houseId?: string },
  ): Promise<InquiryView[]> => {
    const inquiries = await listInquiries(pool, accountId, only);
    return inquiries.map((one) => ({ ...one, from: config.MAIL_FROM ?? null }));
  };

  async function answer(
    reply: FastifyReply,
    accountId: string,
    only: { id?: string; houseId?: string },
  ): Promise<InquiryView> {
    const [view] = await viewsOf(accountId, only);
    if (view === undefined) throw inquiryNotFound();
    void reply.header("cache-control", "no-store");
    return view;
  }

  app.get(path, async (request, reply): Promise<InquiriesView> => {
    const { id } = await requireAccount(request);
    const { houseId } = parseOrThrow(ListSchema, request.query);
    await requireOpen();
    void reply.header("cache-control", "no-store");
    return {
      inquiries: await viewsOf(id, houseId === undefined ? {} : { houseId }),
      isOffered: houseId === undefined ? null : (await recipientFor(pool, houseId)) !== null,
    };
  });

  // Answers with the one already there when this home has one, changed words and all.
  app.post(path, CHANGE, async (request, reply): Promise<InquiryView> => {
    const { id: accountId } = await requireAccount(request);
    const { sessionId, houseId, language } = parseOrThrow(NewSchema, request.body);
    const session = await requireSession((await getRuntime()).sessions, sessionId, accountId);
    const domain = await requireOpen();
    const homes = await homesFor(getRuntime, request);
    const [existing] = await viewsOf(accountId, { houseId });
    if (existing === undefined) {
      const recipient = await recipientFor(pool, houseId);
      if (recipient === null) throw noRecipient();
      const detail = await (await homes.open(session)).detail(houseId);
      if (detail === null) throw new ApiError(404, "HOME_NOT_FOUND", "There is no such home.");
      const { card, inquiry } = detail;
      const homeName = tidyName(language === "ja" ? (card.nameJa ?? card.name) : card.name);
      await createInquiry(pool, domain, {
        accountId,
        sessionId: session.id,
        houseId,
        homeName,
        recipient,
        subject: subjectOf(language, homeName),
        body: inquiry[language],
      });
    }
    return answer(reply, accountId, { houseId });
  });

  app.get(`${path}/:id`, async (request, reply): Promise<InquiryView> => {
    const { id, accountId } = await requireOwn(request);
    await requireOpen();
    return answer(reply, accountId, { id });
  });

  app.put(`${path}/:id`, CHANGE, async (request, reply): Promise<InquiryView> => {
    const own = await requireOwn(request);
    await requireOpen();
    if (!(await editInquiry(pool, own, parseOrThrow(EditSchema, request.body)))) throw goneOut();
    return answer(reply, own.accountId, { id: own.id });
  });

  app.delete(`${path}/:id`, CHANGE, async (request, reply) => {
    const own = await requireOwn(request);
    await requireOpen();
    if (!(await discardInquiry(pool, own))) throw goneOut();
    return reply.status(204).send();
  });

  app.post(`${path}/:id/approve`, CHANGE, async (request, reply): Promise<InquiryView> => {
    const own = await requireOwn(request);
    await requireOpen();
    await homesFor(getRuntime, request);
    const { fingerprint } = parseOrThrow(ApproveSchema, request.body);
    const result = await approveInquiry(pool, own, fingerprint);
    if (result !== "approved") throw REFUSALS[result]();
    return answer(reply, own.accountId, { id: own.id });
  });
}
