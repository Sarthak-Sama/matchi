// Test 10: running a notification job twice sends once.
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { UNKNOWN_FEES } from "@tokyo/shared";
import { localMailer, type Mail, type Mailer } from "@tokyo/shared/server";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";

import { tellWatchers } from "../jobs/room-opened.js";
import { sendNews } from "../jobs/send-notification.js";
import { prepareQueue } from "../queue.js";
import { apiModule } from "../rank.js";
import { heldEmails } from "./email.js";
import { openedMail } from "./templates.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

describe.skipIf(!isLocal)("telling a person a watched home has a room", () => {
  const pool = new Pool({ connectionString: url, max: 2 });
  const sourceId = `watch-${randomUUID().slice(0, 8)}`;
  const sessionId = randomUUID();
  let roomId = "";

  // Stands in for the push service. It answers with the next of these, then 201.
  const answers: number[] = [];
  const received: string[] = [];
  const server = createServer((request, response) => {
    received.push(request.url!);
    request.resume();
    response.writeHead(answers.shift() ?? 201).end();
  });
  const send: typeof fetch = (address, init) =>
    fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}${new URL(String(address)).pathname}`,
      init,
    );

  beforeAll(async () => {
    const keys = generateVAPIDKeys();
    vi.stubEnv("ALERTS_ENABLED", "1");
    vi.stubEnv("VAPID_SUBJECT", "https://matchi.invalid");
    vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
    await once(server.listen(0, "127.0.0.1"), "listening");
    await prepareQueue(pool);
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Watch', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', true)`,
      [sourceId],
    );
    const { rows } = await pool.query<{ room_id: string }>(
      `WITH house AS (
         INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
         VALUES ($1, '/a', 'Test', 'テスト', 'https://homes.invalid/a', 'share_house') RETURNING house_id)
       INSERT INTO public.rooms (house_id, source_key, room_type, rent_yen, fees, unknown_fees,
         status, first_seen_at, last_seen_at)
       SELECT house_id, '1', 'private', 60000, $2, 9, 'open', now(), now() FROM house
       RETURNING room_id`,
      [sourceId, JSON.stringify(UNKNOWN_FEES)],
    );
    roomId = rows[0]!.room_id;
    await pool.query("INSERT INTO public.agent_sessions (id, state) VALUES ($1, '{}')", [
      sessionId,
    ]);
    await pool.query(
      `INSERT INTO public.watches (session_id, kind, house_id, source_id, source_key, url, created_at)
       SELECT $1, 'house', house_id, source_id, source_key, url, now() - interval '10 days'
       FROM public.houses WHERE source_id = $2`,
      [sessionId, sourceId],
    );
    const browser = createECDH("prime256v1");
    await pool.query(
      `INSERT INTO public.push_subscriptions (session_id, endpoint, p256dh, auth)
       VALUES ($1, 'https://fcm.googleapis.com/fcm/send/stand-in', $2, $3)`,
      [sessionId, browser.generateKeys("base64url"), randomBytes(16).toString("base64url")],
    );
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    server.close();
    await pool.query("DELETE FROM public.agent_sessions WHERE id = $1", [sessionId]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [sourceId]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [sourceId]);
    await pool.end();
  });

  // Runs the job twice, as after a crash, and gives back the news it left.
  async function open(daysAgo: number): Promise<{ id: string; state: string }[]> {
    const openedAt = new Date(Date.now() - daysAgo * 24 * 60 * 60_000).toISOString();
    await tellWatchers(pool, roomId, openedAt);
    await tellWatchers(pool, roomId, openedAt);
    const { rows } = await pool.query<{ id: string; state: string }>(
      `SELECT notification_id AS id, state FROM public.notifications
       WHERE session_id = $1 AND opened_at = $2`,
      [sessionId, openedAt],
    );
    return rows;
  }

  it("sends once, however often either job runs or the worker dies", async () => {
    expect(await open(20)).toEqual([]);

    const [first, ...more] = await open(3);
    expect(more).toEqual([]);
    // The service refuses the first try, so the queue tries again.
    answers.push(503);
    await expect(sendNews(pool, first!.id, { send })).rejects.toThrow(/did not take/);
    await sendNews(pool, first!.id, { send });
    await sendNews(pool, first!.id, { send });
    expect(received).toHaveLength(2);

    // Otherwise the next opening is taken for the same room closing and opening again.
    await pool.query("UPDATE public.notifications SET room_id = NULL WHERE session_id = $1", [
      sessionId,
    ]);
    const [second] = await open(2);
    // Killed after the row was taken: the message may have gone out.
    await pool.query(
      "UPDATE public.notifications SET state = 'sending' WHERE notification_id = $1",
      [second!.id],
    );
    await sendNews(pool, second!.id, { send });
    expect(received).toHaveLength(2);
  });
});

// Noon and midnight in Tokyo.
const DAY = new Date("2027-01-15T03:00:00Z");
const NIGHT = new Date("2027-01-15T15:00:00Z");

interface App {
  inject(request: {
    method: "GET" | "POST" | "PUT";
    url: string;
    headers?: Record<string, string>;
    payload?: string | object;
  }): Promise<{ statusCode: number; body: string }>;
  close(): Promise<void>;
}

describe.skipIf(!isLocal)("telling an account by email", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const sourceId = `mail-${randomUUID().slice(0, 8)}`;
  const accounts: string[] = [];
  let folder = "";
  let mailer: Mailer;
  let houses = 0;

  beforeAll(async () => {
    vi.stubEnv("ALERTS_ENABLED", "1");
    vi.stubEnv("API_BASE_URL", "http://localhost:4000");
    vi.stubEnv("CORS_ORIGIN", "http://localhost:3000");
    folder = await mkdtemp(path.join(tmpdir(), "matchi-mail-"));
    mailer = localMailer(folder);
    await prepareQueue(pool);
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Mail', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', true)`,
      [sourceId],
    );
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
    await pool.query("DELETE FROM public.legal_clearances WHERE feature = 'billing'");
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [accounts]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [sourceId]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [sourceId]);
    await pool.end();
  });

  async function conversation(accountId: string): Promise<string> {
    const sessionId = randomUUID();
    await pool.query(
      "INSERT INTO public.agent_sessions (id, state, account_id) VALUES ($1, '{}', $2)",
      [sessionId, accountId],
    );
    return sessionId;
  }

  async function person({ verified = true, wants = true as boolean | null } = {}) {
    const id: string = randomUUID();
    accounts.push(id);
    const email = `${id}@mail.invalid`;
    await pool.query(
      "INSERT INTO auth.users (id, name, email, email_verified) VALUES ($1, '', $2, $3)",
      [id, email, verified],
    );
    if (wants !== null) {
      await pool.query("INSERT INTO public.alert_preferences (account_id, email) VALUES ($1, $2)", [
        id,
        wants,
      ]);
    }
    return { id, email, sessionId: await conversation(id) };
  }

  // A home of its own with one open room, watched from these conversations.
  async function home(...watching: string[]): Promise<string> {
    const { rows } = await pool.query<{ room_id: string; house_id: string }>(
      `WITH house AS (
         INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
         VALUES ($1, $2, 'Test', 'テスト', 'https://homes.invalid/a', 'share_house')
         RETURNING house_id)
       INSERT INTO public.rooms (house_id, source_key, room_type, rent_yen, fees, unknown_fees,
         status, first_seen_at, last_seen_at)
       SELECT house_id, '1', 'private', 60000, $3, 9, 'open', now(), now() FROM house
       RETURNING room_id, house_id`,
      [sourceId, `/${++houses}`, JSON.stringify(UNKNOWN_FEES)],
    );
    for (const sessionId of watching) {
      await pool.query(
        `INSERT INTO public.watches (session_id, kind, house_id, source_id, source_key, url, created_at)
         SELECT $1, 'house', house_id, source_id, source_key, url, now() - interval '1 day'
         FROM public.houses WHERE house_id = $2`,
        [sessionId, rows[0]!.house_id],
      );
    }
    return rows[0]!.room_id;
  }

  const open = (roomId: string) => tellWatchers(pool, roomId, new Date().toISOString());

  async function emailsFor(accountId: string): Promise<{ id: string; state: string }[]> {
    const { rows } = await pool.query<{ id: string; state: string }>(
      `SELECT notification_id::text AS id, state FROM public.notifications
       WHERE account_id = $1 AND channel = 'email' ORDER BY notification_id`,
      [accountId],
    );
    return rows;
  }

  async function mailTo(address: string): Promise<(Mail & { idempotencyKey: string })[]> {
    const files = await readdir(folder);
    const all = await Promise.all(files.map((file) => readFile(path.join(folder, file), "utf8")));
    return all
      .map((text) => JSON.parse(text) as Mail & { idempotencyKey: string })
      .filter((mail) => mail.to === address);
  }

  const send = (id: string, now = DAY) => sendNews(pool, id, { mailer, now });

  // One opening watched by a new person, recorded and not yet sent.
  async function queued() {
    const who = await person();
    const roomId = await home(who.sessionId);
    await open(roomId);
    const [news] = await emailsFor(who.id);
    return { ...who, roomId, id: news!.id, accountId: who.id };
  }

  it("mails nobody who has not asked, or whose address is not verified", async () => {
    const silent = await person({ wants: null });
    const off = await person({ wants: false });
    const unverified = await person({ verified: false });
    await open(await home(silent.sessionId, off.sessionId, unverified.sessionId));
    for (const who of [silent, off, unverified]) expect(await emailsFor(who.id)).toEqual([]);
  });

  it("mails one opening once, to the account that watches it and nobody else", async () => {
    const who = await person();
    const bystander = await person();
    const roomId = await home(who.sessionId, await conversation(who.id));
    const openedAt = new Date().toISOString();
    await tellWatchers(pool, roomId, openedAt);
    await tellWatchers(pool, roomId, openedAt);

    const [news, ...more] = await emailsFor(who.id);
    expect(more).toEqual([]);
    expect(await emailsFor(bystander.id)).toEqual([]);
    await send(news!.id);
    await send(news!.id);
    const [mail, ...again] = await mailTo(who.email);
    expect(again).toEqual([]);
    expect(await mailTo(bystander.email)).toEqual([]);
    expect(mail!.idempotencyKey).toBe(`alert-${news!.id}`);
    expect(mail!.headers).toMatchObject({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(mail!.headers!["List-Unsubscribe"]).toMatch(
      /^<http:\/\/localhost:4000\/v1\/email-alerts\/unsubscribe\/[0-9a-f]{64}>$/,
    );

    // The conversation shows the news once, however many ways it was sent.
    const { watchesOf } = await apiModule<{
      watchesOf(db: Pool, config: object, id: string): Promise<{ news: unknown[] }>;
    }>("homes/watches");
    expect((await watchesOf(pool, { HOMES_SAMPLE: false }, who.sessionId)).news).toHaveLength(1);
  });

  it("tries a refused mail again under the same key, and never one that may have gone", async () => {
    const first = await queued();
    const tried: (string | undefined)[] = [];
    const failing: Mailer = {
      send(mail) {
        tried.push(mail.idempotencyKey);
        return Promise.reject(new Error("The mail service answered 503"));
      },
    };
    await expect(sendNews(pool, first.id, { mailer: failing, now: DAY })).rejects.toThrow(/503/);
    await send(first.id);
    expect((await mailTo(first.email)).map((mail) => mail.idempotencyKey)).toEqual(tried);

    // Killed between sending and recording: the row stays "sending".
    const second = await queued();
    await pool.query(
      "UPDATE public.notifications SET state = 'sending' WHERE notification_id = $1",
      [second.id],
    );
    await send(second.id);
    expect(await mailTo(second.email)).toEqual([]);
  });

  it("drops a queued mail when the room closed, the watch ended or the person said stop", async () => {
    const closed = await queued();
    await pool.query("UPDATE public.rooms SET status = 'closed' WHERE room_id = $1", [
      closed.roomId,
    ]);
    const unwatched = await queued();
    await pool.query("DELETE FROM public.watches WHERE session_id = $1", [unwatched.sessionId]);
    const stopped = await queued();
    await pool.query("UPDATE public.alert_preferences SET email = false WHERE account_id = $1", [
      stopped.accountId,
    ]);
    for (const news of [closed, unwatched, stopped]) {
      await send(news.id);
      expect(await mailTo(news.email)).toEqual([]);
      expect(await emailsFor(news.accountId)).toEqual([{ id: news.id, state: "failed" }]);
    }
  });

  // Gives a conversation a browser that takes push alerts.
  async function browser(sessionId: string): Promise<void> {
    const keys = generateVAPIDKeys();
    vi.stubEnv("VAPID_SUBJECT", "https://matchi.invalid");
    vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
    await pool.query(
      `INSERT INTO public.push_subscriptions (session_id, endpoint, p256dh, auth)
       VALUES ($1::uuid, 'https://fcm.googleapis.com/fcm/send/' || $1::text, $2, $3)`,
      [
        sessionId,
        createECDH("prime256v1").generateKeys("base64url"),
        randomBytes(16).toString("base64url"),
      ],
    );
  }

  async function pushesFor(sessionId: string): Promise<{ id: string; state: string }[]> {
    const { rows } = await pool.query<{ id: string; state: string }>(
      `SELECT notification_id::text AS id, state FROM public.notifications
       WHERE session_id = $1 AND channel = 'push'`,
      [sessionId],
    );
    return rows;
  }

  it("tells nobody whose plan has ended, and everybody while billing is off", async () => {
    const lapsing = await person();
    await browser(lapsing.sessionId);
    await open(await home(lapsing.sessionId));
    const [email] = await emailsFor(lapsing.id);
    const [push] = await pushesFor(lapsing.sessionId);
    await pool.query(
      `INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
       VALUES ('billing', 'test', current_date) ON CONFLICT DO NOTHING`,
    );
    vi.stubEnv("ACCOUNTS_ENABLED", "1");
    vi.stubEnv("BILLING_ENABLED", "1");
    await send(email!.id);
    const unused: typeof fetch = () => Promise.reject(new Error("Nothing should be pushed"));
    await sendNews(pool, push!.id, { send: unused });
    expect(await mailTo(lapsing.email)).toEqual([]);
    expect(await pushesFor(lapsing.sessionId)).toEqual([{ id: push!.id, state: "page" }]);

    const later = await person();
    await open(await home(later.sessionId));
    expect(await emailsFor(later.id)).toEqual([]);

    vi.stubEnv("BILLING_ENABLED", "0");
    const free = await queued();
    await send(free.id);
    expect(await mailTo(free.email)).toHaveLength(1);
  });

  it("holds a mail through the night, and sends it in the morning", async () => {
    const news = await queued();
    await send(news.id, NIGHT);
    expect(await mailTo(news.email)).toEqual([]);
    expect(await heldEmails(pool, NIGHT)).toEqual([]);
    expect(await heldEmails(pool, DAY)).toContain(news.id);
    await send(news.id);
    expect(await mailTo(news.email)).toHaveLength(1);
    expect(await heldEmails(pool, DAY)).not.toContain(news.id);
  });

  it("counts three openings a day, each once however many ways it goes", async () => {
    const who = await person();
    await browser(who.sessionId);
    for (let i = 0; i < 4; i++) await open(await home(who.sessionId));
    expect(await emailsFor(who.id)).toHaveLength(3);
    expect(await pushesFor(who.sessionId)).toHaveLength(3);
  });

  it("unsubscribes on a POST with no sign-in, never on a GET, and only that account", async () => {
    const news = await queued();
    const other = await person();
    const { buildApp } = await apiModule<{ buildApp(deps: object): App }>("application");
    const { testConfig, emptyGraphs } = await apiModule<{
      testConfig(): object;
      emptyGraphs(): unknown;
    }>("test-support/fixtures");
    const { useAccounts } = await apiModule<{ useAccounts(app: App, sessions: object): void }>(
      "auth/current-account",
    );
    const app = buildApp({ config: testConfig(), pool, graphs: emptyGraphs() });
    let signedIn = other.id;
    useAccounts(app, {
      webOrigin: "http://localhost:3000",
      cookieName: "test",
      accountFor: () => Promise.resolve({ id: signedIn, email: "", name: "" }),
    });
    // The app itself leaves these out while accounts are off, as they are in its test settings.
    const { registerNotificationsRoute } = await apiModule<{
      registerNotificationsRoute(app: App, deps: object): void;
    }>("routes/notifications");
    registerNotificationsRoute(app, { pool, isSending: true });
    const mine = { cookie: "test=1", origin: "http://localhost:3000" };
    const wants = async (id: string): Promise<boolean> => {
      signedIn = id;
      const answer = await app.inject({ method: "GET", url: "/v1/me/alerts", headers: mine });
      return (JSON.parse(answer.body) as { email: boolean }).email;
    };
    const { rows } = await pool.query<{ token: string }>(
      "SELECT unsubscribe_token AS token FROM public.alert_preferences WHERE account_id = $1",
      [news.accountId],
    );
    const link = `/v1/email-alerts/unsubscribe/${rows[0]!.token}`;
    const post = (address: string) =>
      app.inject({
        method: "POST",
        url: address,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: "List-Unsubscribe=One-Click",
      });

    const seen = await app.inject({ method: "GET", url: link });
    expect(seen.statusCode).toBe(200);
    expect(seen.body).toContain('<form method="post">');
    expect(await wants(news.accountId)).toBe(true);

    expect((await post(`/v1/email-alerts/unsubscribe/${"0".repeat(64)}`)).statusCode).toBe(404);
    expect((await post(link)).statusCode).toBe(200);
    expect(await wants(news.accountId)).toBe(false);
    expect(await wants(other.id)).toBe(true);
    expect(await emailsFor(news.accountId)).toEqual([{ id: news.id, state: "failed" }]);

    const nobody = await person({ wants: null });
    expect(await wants(nobody.id)).toBe(false);
    const put = (headers: Record<string, string>) =>
      app.inject({ method: "PUT", url: "/v1/me/alerts", headers, payload: { email: true } });
    expect((await put({ ...mine, origin: "https://elsewhere.invalid" })).statusCode).toBe(403);
    expect((await put(mine)).statusCode).toBe(200);
    expect(await wants(nobody.id)).toBe(true);
    await app.close();
  });
});

describe("the words of an alert email", () => {
  const mail = openedMail({
    kind: "house",
    name: 'Maple <script>"x"</script>\r\nBcc: someone',
    monthlyYen: 66000,
    url: "javascript:alert(1)",
    fees: {
      ...UNKNOWN_FEES,
      common: { state: "zero", from: "listing", at: "2027-01-01T00:00:00Z" },
    },
    availableFrom: "2027-02-01",
    lastSeenAt: DAY,
    reportedGone: false,
    sourceName: "Sample site",
    sourceKind: "sample",
    siteUrl: null,
    unsubscribeUrl: "https://api.invalid/u",
    now: DAY,
  });

  it("says what is made up or unstated, and lets nothing from a listing act", () => {
    expect(mail.subject).toMatch(/^Sample: A room has come up at Maple <script>"x"<\/script> Bcc/);
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text).toContain("It is not real.");
    expect(mail.text).toContain("It is not free yet: the advert says from 1 February 2027.");
    expect(mail.text).toContain("Not stated in the advert: utilities, deposit,");
    expect(mail.html).not.toMatch(/<script|<img|javascript:/);
    expect(mail.html).toContain("&lt;script&gt;&quot;x&quot;");
    expect(mail.html).toContain('<a href="https://api.invalid/u">Stop these emails</a>');
  });
});
