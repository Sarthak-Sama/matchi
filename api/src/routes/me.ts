import { Readable } from "node:stream";

import type { ConversationsView, MeView, PlanView, SubscriptionView } from "@tokyo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { requireSession, sessionNotFound } from "../agent/session-guard.js";
import { claimSession, deleteAccount } from "../agent/session-store-pg.js";
import { shortTitle, titleOf } from "../agent/session.js";
import { usedSoFar, type LimitedUse } from "../agent/usage.js";
import { requireAccount } from "../auth/current-account.js";
import { endSubscription } from "../billing/stripe.js";
import { rowsOf, type DbPool } from "../db.js";
import { planOf } from "../homes/entitlements.js";
import { IdParamsSchema, keepMemories } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface MeDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  homesEnabled: boolean;
}

const HEAVY_RATE_LIMIT = { max: 10, timeWindow: "1 minute" };

const ENTITLEMENTS_SQL = `
  SELECT feature, source, until FROM public.entitlements
  WHERE account_id = $1 AND (until IS NULL OR until > now()) ORDER BY feature, source`;

const SUBSCRIPTION_SQL = `
  SELECT state, paid_until AS "paidUntil" FROM public.subscriptions
  WHERE account_id = $1 AND state IS NOT NULL`;

const CONVERSATIONS_SQL = `
  SELECT id, title, created_at AS "createdAt", updated_at AS "updatedAt",
    ARRAY(SELECT anchor->>'label'
          FROM jsonb_array_elements(state #> '{profile,anchors}') AS anchor) AS places
  FROM public.agent_sessions WHERE account_id = $1 ORDER BY updated_at DESC, id`;

interface ConversationRow {
  id: string;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
  places: string[];
}

async function planView(
  { pool, homesEnabled }: MeDeps,
  request: FastifyRequest,
  accountId: string,
): Promise<PlanView> {
  const { homes, limits } = await planOf(request);
  const kinds = Object.keys(limits ?? {}) as LimitedUse[];
  const uses = kinds.map(async (kind) => {
    const { most, per } = limits![kind];
    return { kind, most, per, used: await usedSoFar(pool, accountId, kind, per) };
  });
  return { homeSearch: homesEnabled && homes, uses: await Promise.all(uses) };
}

// Someone who only filled in the form has said nothing to take a title from.
function titleFromPlaces(places: readonly string[]): string | null {
  const named = places.filter((place) => place.trim() !== "");
  return named.length === 0 ? null : shortTitle(`Near ${named.join(" and ")}`);
}

async function conversationsOf(pool: DbPool, accountId: string): Promise<ConversationsView> {
  const rows = await rowsOf<ConversationRow>(pool, CONVERSATIONS_SQL, [accountId]);
  return {
    sessions: rows.map(({ places, title, createdAt, updatedAt, id }) => ({
      id,
      title: title ?? titleFromPlaces(places),
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    })),
  };
}

const listed = (columns: string, from: string, order: string): string =>
  `(SELECT coalesce(json_agg(x), '[]') FROM (SELECT ${columns} FROM ${from} ORDER BY ${order}) x)`;

// Columns are named one by one, so a new one is left out until someone decides it is no secret.
// Left out on purpose: session, sign-in, mail-door and reply-address tokens, passkey keys, the addresses of
// browsers that get alerts, Stripe's ids, and numbers Matchi worked out for itself.
const ACCOUNT_EXPORT_SQL = `
  SELECT u.email, u.name, u.email_verified AS "emailVerified", u.image, u.created_at AS "createdAt",
    ${listed(
      `provider_id AS provider, account_id AS "idThere", created_at AS "createdAt"`,
      "auth.accounts WHERE user_id = u.id",
      "created_at",
    )} AS "outsideSignIns",
    ${listed(
      `name, device_type AS "deviceType", created_at AS "createdAt"`,
      "auth.passkeys WHERE user_id = u.id",
      "created_at",
    )} AS passkeys,
    ${listed(
      `user_agent AS browser, ip_address AS "networkAddress", created_at AS "createdAt",
       expires_at AS "expiresAt"`,
      "auth.sessions WHERE user_id = u.id",
      "created_at",
    )} AS "signedInBrowsers",
    ${listed(
      `feature, source, until, created_at AS "createdAt"`,
      "public.entitlements WHERE account_id = u.id",
      "created_at",
    )} AS entitlements,
    ${listed(
      `state, paid_until AS "paidUntil", created_at AS "createdAt"`,
      "public.subscriptions WHERE account_id = u.id",
      "created_at",
    )} AS subscriptions,
    ${listed("kind, units, tokens, yen, at", "public.usage_ledger WHERE account_id = u.id", "at")}
      AS usage,
    ${listed(
      `state, created_at AS "createdAt",
       'data:' || mime || ';base64,' || translate(encode(image, 'base64'), E'\\n', '') AS image`,
      "public.taste_uploads WHERE account_id = u.id",
      "created_at",
    )} AS "tastePictures",
    ${listed(
      `created_at AS "createdAt", until`,
      "public.mail_doors WHERE account_id = u.id",
      "created_at",
    )} AS "mailDoors",
    ${listed(
      `state, site, homes, message, received_at AS "receivedAt"`,
      "public.mail_door_mails WHERE account_id = u.id",
      "received_at",
    )} AS "mailDoorMails",
    ${listed(
      `home_name AS "homeName", to_address AS "to", subject, body, state,
       approved_at AS "approvedAt", sent_at AS "sentAt", created_at AS "createdAt",
       ${listed(
         `from_address AS "from", subject, body, facts, received_at AS "receivedAt"`,
         "public.inquiry_messages m WHERE m.inquiry_id = i.inquiry_id",
         "received_at",
       )} AS replies`,
      "public.inquiries i WHERE account_id = u.id",
      "created_at",
    )} AS inquiries
  FROM auth.users u WHERE u.id = $1`;

const CONVERSATION_EXPORT_SQL = `
  SELECT s.id, s.title, s.created_at AS "createdAt", s.updated_at AS "updatedAt",
    s.turns AS messages, s.state->'profile' AS profile, s.state->'evidence' AS evidence,
    ${listed(
      `via, site, source_url AS "sourceUrl", seen_at AS "seenAt", home`,
      "public.member_homes WHERE session_id = s.id",
      "seen_at",
    )} AS "homesYouAdded",
    ${listed(
      `kind, name, url, created_at AS "createdAt"`,
      "public.watches WHERE session_id = s.id",
      "created_at",
    )} AS watches,
    ${listed(
      `kind, name, url, monthly_yen AS "monthlyYen", opened_at AS "openedAt", channel, state,
       created_at AS "createdAt"`,
      "public.notifications WHERE session_id = s.id",
      "created_at",
    )} AS alerts,
    ${listed(
      `created_at AS "createdAt"`,
      "public.push_subscriptions WHERE session_id = s.id",
      "created_at",
    )} AS "browsersThatGetAlerts",
    ${listed(
      `room_id AS "roomId", wish, answer, quote, checked_at AS "checkedAt"`,
      "public.wish_answers WHERE session_id = s.id",
      "checked_at",
    )} AS "wishAnswers",
    ${listed(
      `room_id AS "roomId", result, at`,
      "public.availability_checks WHERE session_id = s.id",
      "at",
    )} AS "homesYouReported",
    ${listed(
      `profile, evidence, shortlist, final_pick AS "finalPick", home_shown AS "homesShown",
       home_actions AS "homeActions", created_at AS "createdAt"`,
      "public.session_outcomes WHERE session_id = s.id",
      "created_at",
    )} AS "sharedOutcome",
    ${listed(
      `kind, payload AS details, created_at AS at`,
      "public.agent_events WHERE session_id = s.id",
      "created_at",
    )} AS events
  FROM public.agent_sessions s WHERE s.account_id = $1 ORDER BY s.updated_at DESC, s.id`;

async function exportOf(
  { pool, getRuntime }: MeDeps,
  accountId: string,
): Promise<Record<string, unknown>> {
  const { memories } = await getRuntime();
  const [[account], [alerts = null], conversations, remembered] = await Promise.all([
    rowsOf<object>(pool, ACCOUNT_EXPORT_SQL, [accountId]),
    rowsOf<object>(
      pool,
      `SELECT email, updated_at AS "updatedAt" FROM public.alert_preferences WHERE account_id = $1`,
      [accountId],
    ),
    rowsOf<object>(pool, CONVERSATION_EXPORT_SQL, [accountId]),
    memories?.list(accountId) ?? [],
  ]);
  return {
    exportedAt: new Date().toISOString(),
    account,
    alerts,
    whatMatchiRemembers: remembered,
    conversations,
  };
}

export function registerMeRoute(app: FastifyInstance, deps: MeDeps): void {
  const { pool, getRuntime } = deps;

  app.get("/v1/me", async (request): Promise<MeView> => {
    const { id, email, name } = await requireAccount(request);
    const [entitlements, [subscription = null], plan] = await Promise.all([
      rowsOf<MeView["entitlements"][number]>(pool, ENTITLEMENTS_SQL, [id]),
      rowsOf<SubscriptionView>(pool, SUBSCRIPTION_SQL, [id]),
      planView(deps, request, id),
    ]);
    return { email, name, entitlements, plan, subscription };
  });

  app.get("/v1/me/sessions", async (request): Promise<ConversationsView> => {
    const { id } = await requireAccount(request);
    return conversationsOf(pool, id);
  });

  app.get("/v1/me/export", { config: { rateLimit: HEAVY_RATE_LIMIT } }, async (request, reply) => {
    const { id } = await requireAccount(request);
    const text = JSON.stringify(await exportOf(deps, id), null, 2);
    return reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", 'attachment; filename="matchi-export.json"')
      .header("cache-control", "no-store")
      .send(Readable.from([text])); // Streamed: Vercel refuses a plain answer over 4.5 MB.
  });

  app.delete("/v1/me", { config: { rateLimit: HEAVY_RATE_LIMIT } }, async (request, reply) => {
    const account = await requireAccount(request);
    await deleteAccount(pool, account, (db) =>
      endSubscription(db, app.stripe, account.id, request.log),
    );
    return reply.status(204).send();
  });

  app.post("/v1/agent/session/:id/claim", async (request, reply) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const account = await requireAccount(request);
    const runtime = await getRuntime();
    const session = await requireSession(runtime.sessions, id, account.id);
    if (!(await claimSession(pool, id, account.id, titleOf(session)))) throw sessionNotFound(id);
    await keepMemories(runtime, { ...session, accountId: account.id }, request.log);
    return reply.status(204).send();
  });
}
