// Email alerts: the switch on an account, and the link in every email that turns them off without
// signing in (RFC 8058). Opening the link changes nothing, because mail scanners open links.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { requireAccount } from "../auth/current-account.js";
import { rowsOf, type DbPool } from "../db.js";
import { parseOrThrow } from "./lib/validation.js";

export interface NotificationsDeps {
  pool: DbPool;
  isSending: boolean;
}

const UNSUBSCRIBE_PATH = "/v1/email-alerts/unsubscribe";

const PreferencesSchema = z.object({ email: z.boolean() });
const TokenSchema = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) });

// Emails still waiting are dropped with the same statement that turns them off.
const STOP = `
  WITH off AS (
    UPDATE public.alert_preferences SET email = false, updated_at = now()
    WHERE unsubscribe_token = $1 RETURNING account_id),
  dropped AS (
    UPDATE public.notifications n SET state = 'failed' FROM off
    WHERE n.account_id = off.account_id AND n.channel = 'email' AND n.state = 'pending')
  SELECT account_id FROM off`;

async function setEmail(pool: DbPool, accountId: string, email: boolean): Promise<void> {
  const [row] = await rowsOf<{ token: string }>(
    pool,
    `INSERT INTO public.alert_preferences (account_id, email) VALUES ($1, $2)
     ON CONFLICT (account_id) DO UPDATE SET email = excluded.email, updated_at = now()
     RETURNING unsubscribe_token AS token`,
    [accountId, email],
  );
  if (!email) await rowsOf(pool, STOP, [row!.token]);
}

const page = (reply: FastifyReply, status: number, body: string): FastifyReply =>
  reply
    .status(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("cache-control", "no-store")
    .send(
      `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Matchi email alerts</title></head>
<body>${body}</body></html>
`,
    );

// The token is a key, so the log leaves the address out.
const logSerializers = {
  req: (request: FastifyRequest): string =>
    `${request.method} ${UNSUBSCRIBE_PATH}/… from ${request.ip}`,
};

export function registerUnsubscribe(app: FastifyInstance, pool: DbPool): void {
  void app.register(
    (instance, _opts, done) => {
      // A mail program posts a form. What it says doesn't matter: the address says who.
      instance.addContentTypeParser(
        ["application/x-www-form-urlencoded", "multipart/form-data"],
        { parseAs: "string", bodyLimit: 1024 },
        (_request, _body, parsed) => parsed(null, null),
      );

      instance.get(`${UNSUBSCRIBE_PATH}/:token`, async (_request, reply) =>
        page(
          reply,
          200,
          `<h1>Stop Matchi's email alerts?</h1>
<form method="post"><input type="hidden" name="List-Unsubscribe" value="One-Click">
<button type="submit">Stop these emails</button></form>`,
        ),
      );

      instance.post(`${UNSUBSCRIBE_PATH}/:token`, async (request, reply) => {
        const params = TokenSchema.safeParse(request.params);
        const stopped = params.success ? await rowsOf(pool, STOP, [params.data.token]) : [];
        return stopped.length > 0
          ? page(
              reply,
              200,
              "<h1>Email alerts are off</h1><p>Matchi will send you no more of them.</p>",
            )
          : page(reply, 404, "<h1>This link doesn't work</h1><p>Sign in to Matchi instead.</p>");
      });
      done();
    },
    { logSerializers },
  );
}

export function registerNotificationsRoute(app: FastifyInstance, deps: NotificationsDeps): void {
  const { pool, isSending } = deps;

  app.get("/v1/me/alerts", async (request) => {
    const { id } = await requireAccount(request);
    const [row] = await rowsOf<{ email: boolean }>(
      pool,
      "SELECT email FROM public.alert_preferences WHERE account_id = $1",
      [id],
    );
    return { email: row?.email ?? false, isSending };
  });

  app.put("/v1/me/alerts", async (request) => {
    const { id } = await requireAccount(request);
    const { email } = parseOrThrow(PreferencesSchema, request.body);
    await setEmail(pool, id, email);
    return { email, isSending };
  });
}
