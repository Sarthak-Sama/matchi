// The private address: who it belongs to, and what a notice of a mail may do.
import { createHmac, randomBytes, randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { useAccounts } from "../auth/current-account.js";
import { buildApp } from "../application.js";
import { loadConfig } from "../config.js";
import { registerErrorHandler } from "../error-handler.js";
import { noteMail, type MailDoorView } from "../homes/mail-door.js";
import { emptyGraphs, testConfig } from "../test-support/fixtures.js";
import { registerInboundEmailRoute, registerMailDoorRoute } from "./inbound-email.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name. The API may
// not depend on the worker, whose code makes the queue's tables, so that is loaded by its address.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const DOMAIN = "in.matchi.invalid";
const KEY = randomBytes(24).toString("base64");

describe.skipIf(!isLocal)("the mail door", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const [ann, bob] = [randomUUID(), randomUUID()];
  const app = Fastify();

  beforeAll(async () => {
    const queue = new URL("../../../worker/src/queue.ts", import.meta.url).href;
    await ((await import(queue)) as { prepareQueue(db: Pool): Promise<void> }).prepareQueue(pool);
    for (const id of [ann, bob]) {
      await pool.query("INSERT INTO auth.users (id, name, email) VALUES ($1, 'Test', $2)", [
        id,
        `${id}@example.com`,
      ]);
    }
    registerErrorHandler(app);
    // The cookie is the account's id here; auth.integration.test.ts covers real ones.
    useAccounts(app, {
      webOrigin: "https://web.invalid",
      cookieName: "who",
      accountFor: async (cookie) => ({ id: cookie.slice(4), email: "", name: "" }),
    });
    registerInboundEmailRoute(app, {
      secret: `whsec_${KEY}`,
      take: (mail) => noteMail(pool, DOMAIN, mail),
    });
    registerMailDoorRoute(app, { pool, domain: DOMAIN });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [[ann, bob]]);
    await pool.end();
  });

  const door = async (method: "GET" | "POST" | "DELETE", who: string) =>
    app.inject({
      method,
      url: "/v1/me/maildoor",
      headers: { cookie: `who=${who}`, origin: "https://web.invalid" },
    });
  const open = async (who: string): Promise<string> =>
    (await door("POST", who)).json<MailDoorView>().address!;

  const notice = (to: string[], id: string = randomUUID(), more: object = {}): string =>
    JSON.stringify({ type: "email.received", data: { email_id: id, to, ...more } });
  const deliver = (
    body: string,
    {
      key = KEY,
      at = Date.now(),
      signed = body,
    }: { key?: string; at?: number; signed?: string } = {},
  ) => {
    const seconds = String(Math.floor(at / 1000));
    const signature = createHmac("sha256", Buffer.from(key, "base64"))
      .update(`msg_1.${seconds}.${signed}`)
      .digest("base64");
    return app.inject({
      method: "POST",
      url: "/v1/inbound/email",
      headers: {
        "content-type": "application/json",
        "svix-id": "msg_1",
        "svix-timestamp": seconds,
        "svix-signature": `v1,bm90IHRoaXM= v1,${signature}`,
      },
      payload: body,
    });
  };
  const mailsOf = async (who: string): Promise<string[]> => {
    const { rows } = await pool.query<{ id: string }>(
      "SELECT mail_id AS id FROM public.mail_door_mails WHERE account_id = $1",
      [who],
    );
    return rows.map(({ id }) => id);
  };

  it("notes a signed mail once, for the account whose address it reached and no other", async () => {
    const [hers, his] = [await open(ann), await open(bob)];
    expect(hers).toMatch(/^[0-9a-f]{40}@in\.matchi\.invalid$/);
    expect(hers).not.toBe(his);
    const id = randomUUID();
    const answers = [
      await deliver(notice([hers.toUpperCase()], id)),
      await deliver(notice([hers], id)),
      // An address nobody has is answered in the same words.
      await deliver(notice([`${"0".repeat(40)}@${DOMAIN}`])),
      await deliver(notice([hers.replace(DOMAIN, "elsewhere.invalid")])),
    ];
    for (const answer of answers) {
      expect([answer.statusCode, answer.body]).toEqual([200, '{"received":true}']);
    }
    expect(await mailsOf(ann)).toEqual([id]);
    expect(await mailsOf(bob)).toEqual([]);
    // Sent on from the person's own inbox.
    const sentOn = randomUUID();
    await deliver(notice(["bob@example.com"], sentOn, { received_for: [his] }));
    expect(await mailsOf(bob)).toEqual([sentOn]);
  });

  it("refuses a bad signature, a changed body, an old notice and one that is too big", async () => {
    const before = await mailsOf(ann);
    const body = notice([(await door("GET", ann)).json<MailDoorView>().address!]);
    const refused = [
      await deliver(body, { key: randomBytes(24).toString("base64") }),
      await deliver(body, { signed: `${body} ` }),
      await deliver(body, { at: Date.now() - 6 * 60_000 }),
      await app.inject({ method: "POST", url: "/v1/inbound/email", payload: JSON.parse(body) }),
    ];
    expect(refused.map((answer) => answer.statusCode)).toEqual([400, 400, 400, 400]);
    const big = notice([], randomUUID(), { subject: "x".repeat(300_000) });
    expect((await deliver(big)).statusCode).toBe(413);
    expect(await mailsOf(ann)).toEqual(before);
  });

  it("stops an address at once when it is replaced or closed, and limits a day's mail", async () => {
    const old = await open(ann);
    const next = await open(ann);
    await deliver(notice([old]));
    expect(await mailsOf(ann)).toEqual([]);
    for (let i = 0; i < 42; i += 1) await deliver(notice([next]));
    expect(await mailsOf(ann)).toHaveLength(40);
    expect((await door("DELETE", ann)).statusCode).toBe(204);
    await deliver(notice([next]));
    expect((await door("GET", ann)).json()).toEqual({ address: null, messages: [], read: [] });
    expect((await app.inject({ url: "/v1/me/maildoor" })).statusCode).toBe(401);
  });

  it("is off by default, and needs its settings to be on", async () => {
    const off = buildApp({ config: testConfig(), pool, graphs: emptyGraphs() });
    const answer = await off.inject({ method: "POST", url: "/v1/inbound/email", payload: {} });
    expect(answer.statusCode).toBe(404);
    await off.close();
    const env = { DATABASE_URL: "postgresql://x", MAIL_DOOR_ENABLED: "1" };
    expect(() => loadConfig(env)).toThrow(/ACCOUNTS_ENABLED[\s\S]*MAIL_DOOR_DOMAIN[\s\S]*whsec_/);
  });
});
