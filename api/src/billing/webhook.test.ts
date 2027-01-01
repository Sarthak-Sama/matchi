import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import type { MeView } from "@tokyo/shared";
import { Pool } from "pg";
import { Stripe } from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../application.js";
import { emptyGraphs, testConfig } from "../test-support/fixtures.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const pool = new Pool({ connectionString: url, max: 8 });
afterAll(() => pool.end());

const WEB = "http://localhost:3000";
const SECRET = randomUUID() + randomUUID();
const KEY = "sk_stand_in";
const WEBHOOK_SECRET = "whsec_stand_in";
const DAY = 86_400;

// A stand-in for Stripe on this computer, spoken to by Stripe's own library.
interface StandInSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  cancellation_details: { reason: string | null };
  latest_invoice: { id: string; status: string };
  items: { data: { current_period_start: number; current_period_end: number }[] };
}
interface StandIn {
  customers: Map<string, { id: string; account: string | null; deleted: boolean }>;
  subscriptions: StandInSubscription[];
  sessions: { id: string; customer: string; status: string; url: string }[];
  price: Record<string, unknown>;
  calls: string[];
  isDown: boolean;
  // Runs before an answer about subscriptions is sent, after it was decided.
  beforeAnswer: (() => Promise<void>) | null;
}
const PRICE = {
  id: "price_stand_in",
  active: true,
  currency: "jpy",
  unit_amount: 1480,
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  tax_behavior: "inclusive",
};
const stripeNow: StandIn = {
  customers: new Map(),
  subscriptions: [],
  sessions: [],
  price: PRICE,
  calls: [],
  isDown: false,
  beforeAnswer: null,
};

async function bodyOf(request: IncomingMessage): Promise<URLSearchParams> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return new URLSearchParams(Buffer.concat(parts).toString());
}

const listOf = (data: object[]) => ({ object: "list", data, has_more: false });

async function answer(request: IncomingMessage): Promise<object | null> {
  const { pathname, searchParams } = new URL(request.url ?? "", "http://stripe.invalid");
  const route = `${request.method ?? ""} ${pathname.replace(/\/(cus|cs|price)_\w+/, "/:id")}`;
  const id = /(cus|cs)_\w+/.exec(pathname)?.[0] ?? "";
  const body = await bodyOf(request);
  const newId = (kind: string) => `${kind}_${randomBytes(8).toString("hex")}`;
  stripeNow.calls.push(route);
  const theirs = <T extends { customer: string }>(all: T[]): T[] =>
    all.filter(({ customer }) => customer === searchParams.get("customer"));
  switch (route) {
    case "POST /v1/customers": {
      const made = { id: newId("cus"), account: body.get("metadata[account_id]"), deleted: false };
      stripeNow.customers.set(made.id, made);
      return made;
    }
    case "GET /v1/prices/:id":
      return stripeNow.price;
    case "GET /v1/customers/:id":
      return stripeNow.customers.get(id) ?? null;
    case "DELETE /v1/customers/:id": {
      const gone = stripeNow.customers.get(id);
      if (gone === undefined) return null;
      gone.deleted = true;
      for (const one of stripeNow.subscriptions) if (one.customer === id) one.status = "canceled";
      return gone;
    }
    case "GET /v1/subscriptions": {
      const found = JSON.parse(JSON.stringify(theirs(stripeNow.subscriptions))) as object[];
      const wait = stripeNow.beforeAnswer;
      stripeNow.beforeAnswer = null;
      await wait?.();
      return listOf(found);
    }
    case "GET /v1/checkout/sessions":
      return listOf(theirs(stripeNow.sessions).filter(({ status }) => status === "open"));
    case "POST /v1/checkout/sessions": {
      const made = {
        id: newId("cs"),
        customer: body.get("customer") ?? "",
        status: "open",
        url: "https://checkout.stripe.invalid/x",
      };
      stripeNow.sessions.push(made);
      return made;
    }
    case "POST /v1/checkout/sessions/:id/expire": {
      const open = stripeNow.sessions.find((one) => one.id === id);
      if (open) open.status = "expired";
      return open ?? null;
    }
    case "POST /v1/billing_portal/sessions":
      return { id: "bps_x", url: `https://portal.stripe.invalid/${body.get("customer") ?? ""}` };
    default:
      return null;
  }
}

const server = createServer((request, response) => {
  void (stripeNow.isDown ? Promise.resolve(null) : answer(request)).then((found) => {
    const status = found === null ? 400 : 200;
    response.writeHead(status, { "content-type": "application/json" });
    const error = { type: "invalid_request_error", message: `secret ${KEY}` };
    response.end(JSON.stringify(found ?? { error }));
  });
});

vi.mock("./stripe.js", async (original) => ({
  ...(await original<object>()),
  createStripe: (key: string) =>
    Promise.resolve(
      new Stripe(key, {
        host: "127.0.0.1",
        port: (server.address() as AddressInfo).port,
        protocol: "http",
        maxNetworkRetries: 0,
        telemetry: false,
      }),
    ),
}));

interface Person {
  id: string;
  headers: Record<string, string>;
}

describe.skipIf(!isLocal)("paying for a plan", () => {
  const signer = new Stripe(KEY);
  const people: string[] = [];
  const events: string[] = [];
  const build = (BILLING_ENABLED = true, withKeys = true) =>
    buildApp({
      config: testConfig({
        ACCOUNTS_ENABLED: true,
        BILLING_ENABLED,
        HOMES_ENABLED: true,
        CORS_ORIGIN: WEB,
        API_BASE_URL: "http://localhost:4000",
        AUTH_SECRET: SECRET,
        RATE_LIMIT_MAX: 10_000,
        ...(withKeys && {
          STRIPE_SECRET_KEY: KEY,
          STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
          STRIPE_PRICE_ID: "price_stand_in",
          PLAN_PRICE_YEN: "1480",
        }),
      }),
      pool,
      graphs: emptyGraphs(),
    });
  let [app, unsold, keyless]: ReturnType<typeof build>[] = [];

  const setCleared = (on: boolean) =>
    pool.query(
      on
        ? `INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
           VALUES ('billing', 'billing-test', '2026-01-01') ON CONFLICT DO NOTHING`
        : "DELETE FROM public.legal_clearances WHERE opinion = 'billing-test'",
    );

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    [app, unsold, keyless] = [build(), build(false), build(false, false)];
    await Promise.all([app, unsold, keyless].map((one) => one!.ready()));
  });
  beforeEach(async () => {
    Object.assign(stripeNow, { calls: [], isDown: false, beforeAnswer: null, price: PRICE });
    await setCleared(true);
  });
  afterAll(async () => {
    await Promise.all([app, unsold, keyless].map((one) => one?.close()));
    await setCleared(false);
    await pool.query("DELETE FROM public.billing_events WHERE event_id = ANY($1)", [events]);
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [people]);
    server.close();
  });

  const signIn = async (): Promise<Person> => {
    const token = randomBytes(24).toString("hex");
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO auth.users (name, email, email_verified) VALUES ('Test', $1, true) RETURNING id",
      [`${randomUUID()}@example.com`],
    );
    const { id } = rows[0]!;
    people.push(id);
    await pool.query(
      `INSERT INTO auth.sessions (user_id, token, expires_at)
       VALUES ($1, $2, now() + interval '1 day')`,
      [id, token],
    );
    const signature = createHmac("sha256", SECRET).update(token).digest("base64");
    const cookie = `matchi.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
    return { id, headers: { cookie, origin: WEB } };
  };
  let callers = 0;
  const call = (method: "GET" | "POST" | "DELETE", path: string, who?: Person, on = app!) => {
    callers += 1;
    const remoteAddress = `10.3.0.${String(callers)}`;
    return on.inject({ method, url: path, remoteAddress, ...(who && { headers: who.headers }) });
  };
  const checkout = (who?: Person, on = app!) => call("POST", "/v1/billing/checkout", who, on);
  const me = async (who: Person) => (await call("GET", "/v1/me", who)).json<MeView>();

  const eventOf = (customer: string, type = "customer.subscription.updated") => {
    const id = `evt_${randomBytes(8).toString("hex")}`;
    events.push(id);
    // The rest is a lie on purpose: nothing but the customer may be believed.
    const object = { customer, status: "active", metadata: { account_id: people[0] } };
    return JSON.stringify({ id, object: "event", type, data: { object } }, null, 2);
  };
  const send = (payload: string, secret = WEBHOOK_SECRET, signed = payload, timestamp?: number) =>
    app!.inject({
      method: "POST",
      url: "/v1/billing/webhook",
      payload,
      headers: {
        "content-type": "application/json",
        "stripe-signature": signer.webhooks.generateTestHeaderString({
          payload: signed,
          secret,
          ...(timestamp !== undefined && { timestamp }),
        }),
      },
    });

  const seconds = Math.floor(Date.now() / 1000);
  const [START, END] = [seconds - 10 * DAY, seconds + 20 * DAY];
  const iso = (at: number): string => new Date(at * 1000).toISOString();

  // What happens at Stripe when somebody pays on its page.
  const buy = async (): Promise<{ who: Person; bought: StandInSubscription }> => {
    const who = await signIn();
    const opened = await checkout(who);
    expect(opened.json(), opened.body).toEqual({ url: "https://checkout.stripe.invalid/x" });
    const session = stripeNow.sessions.at(-1)!;
    session.status = "complete";
    const bought: StandInSubscription = {
      id: `sub_${randomBytes(8).toString("hex")}`,
      customer: session.customer,
      status: "active",
      cancel_at: null,
      cancel_at_period_end: false,
      cancellation_details: { reason: null },
      latest_invoice: { id: "in_x", status: "paid" },
      items: { data: [{ current_period_start: START, current_period_end: END }] },
    };
    stripeNow.subscriptions.unshift(bought);
    return { who, bought };
  };
  const stored = async ({ id }: Person) =>
    (
      await pool.query<{ row: object }>(
        `SELECT to_jsonb(s) AS row FROM public.subscriptions s WHERE account_id = $1
         UNION ALL SELECT to_jsonb(e) FROM public.entitlements e WHERE account_id = $1`,
        [id],
      )
    ).rows;

  it("refuses a bad signature, and applies the same event once", async () => {
    const { who, bought } = await buy();
    const payload = eventOf(bought.customer, "checkout.session.completed");
    const before = await stored(who);
    const refused = [
      await send(payload, "whsec_other"),
      await send(payload, WEBHOOK_SECRET, `${payload} `),
      await send(payload, WEBHOOK_SECRET, payload, seconds - 3600),
      await app!.inject({
        method: "POST",
        url: "/v1/billing/webhook",
        payload,
        headers: { "content-type": "application/json" },
      }),
    ];
    expect(refused.map(({ statusCode }) => statusCode)).toEqual([400, 400, 400, 400]);
    expect(await stored(who)).toEqual(before);
    expect((await me(who)).plan.homeSearch).toBe(false);

    stripeNow.calls = [];
    const twice = await Promise.all([send(payload), send(payload)]);
    expect(twice.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    expect(stripeNow.calls).toEqual(["GET /v1/subscriptions"]);
    const view = await me(who);
    expect(view.plan.homeSearch).toBe(true);
    expect(view.subscription).toEqual({ state: "active", paidUntil: iso(END) });

    const after = await stored(who);
    bought.status = "canceled";
    expect((await send(payload)).statusCode).toBe(200);
    expect(await stored(who)).toEqual(after);
  });

  it("never lets an older answer replace a newer one", async () => {
    const { who, bought } = await buy();
    // The first event is answered with the state before the cancellation, and held there.
    let second: ReturnType<typeof send> | undefined;
    stripeNow.beforeAnswer = async () => {
      bought.cancel_at_period_end = true;
      second = send(eventOf(bought.customer));
      await new Promise((resolve) => setTimeout(resolve, 200));
    };
    expect((await send(eventOf(bought.customer))).statusCode).toBe(200);
    expect((await second)!.statusCode).toBe(200);
    expect((await me(who)).subscription?.state).toBe("ending");
  });

  it("follows renewing, failing, paying late, cancelling and ending", async () => {
    const { who, bought } = await buy();
    const after = async (change: Partial<StandInSubscription>) => {
      Object.assign(bought, change);
      expect((await send(eventOf(bought.customer))).statusCode).toBe(200);
      const { plan, subscription, entitlements } = await me(who);
      return { on: plan.homeSearch, ...subscription, until: entitlements[0]?.until };
    };
    const period = (start: number, end: number) => ({
      items: { data: [{ current_period_start: start, current_period_end: end }] },
    });
    const invoice = (status: string) => ({ latest_invoice: { id: "in_x", status } });
    const unpaid = { status: "past_due", ...invoice("open") };

    // Two days into a period whose payment failed: seven days in all.
    const lately = seconds - 2 * DAY;
    expect(await after({ ...unpaid, ...period(lately, lately + 30 * DAY) })).toEqual({
      on: true,
      state: "payment_failed",
      paidUntil: iso(lately),
      until: iso(lately + 7 * DAY),
    });
    expect(await after(period(seconds - 8 * DAY, seconds + 22 * DAY))).toMatchObject({ on: false });
    expect(await after({ status: "active", ...invoice("paid") })).toMatchObject({
      on: true,
      state: "active",
    });
    expect(await after({ cancel_at_period_end: true })).toEqual({
      on: true,
      state: "ending",
      paidUntil: iso(seconds + 22 * DAY),
      until: iso(seconds + 22 * DAY),
    });
    // Ended at once instead: the days paid for stay.
    expect(await after({ status: "canceled" })).toMatchObject({ on: true, state: "ended" });
    expect(await after(period(seconds - 31 * DAY, seconds - DAY))).toMatchObject({ on: false });
    expect(
      await after({ status: "canceled", ...invoice("open"), ...period(START, END) }),
    ).toMatchObject({ on: false, state: "ended" });
  });

  it("files a payment under the account that began it, and sells it no second one", async () => {
    const { who, bought } = await buy();
    const other = await signIn();
    expect(stripeNow.customers.get(bought.customer)?.account).toBe(who.id);
    await send(eventOf(bought.customer));
    expect((await me(who)).plan.homeSearch).toBe(true);
    expect((await me(other)).plan.homeSearch).toBe(false);
    expect((await me(other)).subscription).toBeNull();
    expect((await send(eventOf("cus_unknown"))).statusCode).toBe(200);

    expect((await checkout(who)).json()).toMatchObject({ error: { code: "ALREADY_SUBSCRIBED" } });
    const portal = await call("POST", "/v1/billing/portal", who);
    expect(portal.json()).toEqual({ url: `https://portal.stripe.invalid/${bought.customer}` });
    expect((await call("POST", "/v1/billing/portal", other)).statusCode).toBe(404);
    expect((await call("POST", "/v1/billing/portal")).statusCode).toBe(401);

    // Two tabs: only the last page can still be paid.
    const both = await Promise.all([checkout(other), checkout(other)]);
    expect(both.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    const [mine] = (
      await pool.query("SELECT customer_id FROM public.subscriptions WHERE account_id = $1", [
        other.id,
      ])
    ).rows as { customer_id: string }[];
    const open = stripeNow.sessions.filter(
      (one) => one.customer === mine!.customer_id && one.status === "open",
    );
    expect(open).toHaveLength(1);
  });

  it("sells nothing without the flag or the legal record, but lets a payer out", async () => {
    const { who, bought } = await buy();
    await send(eventOf(bought.customer));
    const other = await signIn();
    expect((await checkout(other, unsold)).statusCode).toBe(403);
    await setCleared(false);
    expect((await checkout(other)).statusCode).toBe(403);
    expect((await checkout()).statusCode).toBe(401);
    expect((await checkout(other, keyless)).statusCode).toBe(404);
    expect((await call("POST", "/v1/billing/portal", who, unsold)).statusCode).toBe(200);
  });

  it("sells nothing at a price other than the advertised one", async () => {
    const who = await signIn();
    const yearly = { interval: "year", interval_count: 1, usage_type: "licensed" };
    const wrong = [{ unit_amount: 14_800 }, { tax_behavior: "exclusive" }, { recurring: yearly }];
    for (const change of wrong) {
      stripeNow.price = { ...PRICE, ...change };
      expect((await checkout(who)).statusCode).toBe(403);
    }
    stripeNow.price = PRICE;
    expect(stripeNow.calls).not.toContain("POST /v1/checkout/sessions");
    expect((await checkout(who)).statusCode).toBe(200);
  });

  it("ends the subscription of a deleted account, or deletes nothing", async () => {
    const { who, bought } = await buy();
    await send(eventOf(bought.customer));
    const isThere = async () =>
      (await pool.query("SELECT 1 FROM auth.users WHERE id = $1", [who.id])).rowCount === 1;
    const refusal = { error: { code: "BILLING_UNAVAILABLE" } };

    expect((await call("DELETE", "/v1/me", who, keyless)).json()).toMatchObject(refusal);
    stripeNow.isDown = true;
    const failed = await call("DELETE", "/v1/me", who);
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toMatchObject(refusal);
    expect(failed.body).not.toContain(KEY);
    stripeNow.isDown = false;
    // A key of another Stripe account knows no such customer. That is no reason to go on.
    const customer = stripeNow.customers.get(bought.customer)!;
    stripeNow.customers.delete(customer.id);
    expect((await call("DELETE", "/v1/me", who)).statusCode).toBe(502);
    expect([await isThere(), bought.status]).toEqual([true, "active"]);

    stripeNow.customers.set(customer.id, customer);
    expect((await call("DELETE", "/v1/me", who)).statusCode).toBe(204);
    expect([await isThere(), bought.status, customer.deleted]).toEqual([false, "canceled", true]);
    // What Stripe then reports is about nobody.
    const late = await send(eventOf(customer.id, "customer.subscription.deleted"));
    expect(late.statusCode).toBe(200);
  });
});
