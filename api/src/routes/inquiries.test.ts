// An inquiry from draft to reply, and everything that must stop it. Mail goes to a folder made for
// this test, and every address ends in .invalid.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { InquiriesView, InquiryView } from "@tokyo/shared";
import { localMailer, type Mail, type Mailer } from "@tokyo/shared/server";
import Fastify from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { useAccounts } from "../auth/current-account.js";
import { registerErrorHandler } from "../error-handler.js";
import { noteReply } from "../homes/inquiries.js";
import { registerInquiriesRoute } from "./inquiries.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name. The API may
// not depend on the worker, so its jobs are loaded by their address.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const worker = <T>(file: string): Promise<T> =>
  import(new URL(`../../../worker/src/${file}.ts`, import.meta.url).href) as Promise<T>;

const WEB = "https://web.invalid";
const OPERATOR = "rent@operator.invalid";
const TEXT = "お世話になります。\n清掃費を教えてください。";

describe.skipIf(!isLocal)("an inquiry", () => {
  const pool = new Pool({ connectionString: url, max: 5 });
  const settings = {
    INQUIRY_SEND_ENABLED: true,
    REPLY_READING_ENABLED: true,
    MAIL_DOOR_DOMAIN: "in.matchi.invalid",
    MAIL_FROM: undefined,
  };
  const ann = randomUUID();
  const sourceId = `inquiry-${ann.slice(0, 8)}`;
  const houses: string[] = [];
  const app = Fastify();
  let session: string;
  let dir: string;
  let send: (db: Pool, id: string, mailer?: Mailer) => Promise<string>;
  let read: (db: Pool, mail: object, store: object) => Promise<string>;
  let storeIn: (dir: string) => object;

  const setLocks = async (locks: { send?: boolean; read?: boolean; law?: string[] }) => {
    settings.INQUIRY_SEND_ENABLED = locks.send ?? true;
    settings.REPLY_READING_ENABLED = locks.read ?? true;
    vi.stubEnv("INQUIRY_SEND_ENABLED", settings.INQUIRY_SEND_ENABLED ? "1" : "0");
    vi.stubEnv("REPLY_READING_ENABLED", settings.REPLY_READING_ENABLED ? "1" : "0");
    await pool.query(
      "DELETE FROM public.legal_clearances WHERE feature IN ('inquiry_send', 'reply_reading')",
    );
    await pool.query(
      `INSERT INTO public.legal_clearances (feature, opinion, opinion_date)
       SELECT unnest($1::text[]), 'inquiry-test', '2026-12-01'`,
      [locks.law ?? ["inquiry_send", "reply_reading"]],
    );
  };

  beforeAll(async () => {
    // Nothing here may reach a real mail service.
    vi.stubEnv("RESEND_API_KEY", "");
    dir = await mkdtemp(path.join(tmpdir(), "matchi-mail-"));
    await (await worker<{ prepareQueue(db: Pool): Promise<void> }>("queue")).prepareQueue(pool);
    send = (await worker<{ sendInquiry: typeof send }>("jobs/send-inquiry")).sendInquiry;
    read = (await worker<{ readReply: typeof read }>("jobs/read-reply")).readReply;
    storeIn = (await worker<{ localStore: typeof storeIn }>("jobs/read-alert-mail")).localStore;

    await pool.query("INSERT INTO auth.users (id, name, email) VALUES ($1, 'Test', $2)", [
      ann,
      `${ann}@example.com`,
    ]);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version, account_id)
       VALUES (gen_random_uuid(), '{}', '{}', '[]', 1, $1) RETURNING id`,
      [ann],
    );
    session = rows[0]!.id;
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Test', 'https://www.operator.invalid/', 'owner', 'stored', 'terms_allow', true)`,
      [sourceId],
    );
    await pool.query(
      `INSERT INTO public.operator_contacts (source_id, email, found_on)
       VALUES ($1, $2, 'https://operator.invalid/contact')`,
      [sourceId, OPERATOR],
    );
    const made = await pool.query<{ id: string }>(
      `INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
       SELECT $1, n::text, 'Test', 'テスト', 'https://operator.invalid/' || n, 'share_house'
       FROM generate_series(1, 12) n RETURNING house_id::text AS id`,
      [sourceId],
    );
    houses.push(...made.rows.map((row) => row.id));

    registerErrorHandler(app);
    // The cookie is the account's id here; auth.integration.test.ts covers real ones.
    useAccounts(app, {
      webOrigin: WEB,
      cookieName: "who",
      accountFor: async (cookie) => ({ id: cookie.slice(4), email: "", name: "" }),
    });
    const detail = async () => ({
      card: { name: "Test House", nameJa: "テスト荘" },
      inquiry: { ja: TEXT, en: "Hello" },
    });
    const runtime = {
      sessions: {
        get: async (id: string) => (id === session ? { id, accountId: ann } : undefined),
      },
      homes: { open: async () => ({ detail }) },
    } as unknown as AgentRuntime;
    registerInquiriesRoute(app, { getRuntime: async () => runtime, pool, config: settings });
    await app.ready();
  });

  beforeEach(async () => {
    await setLocks({});
    await pool.query("DELETE FROM public.inquiries WHERE account_id = $1", [ann]);
    await rm(dir, { recursive: true, force: true });
    await mkdir(path.join(dir, "inbound"), { recursive: true });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
    await rm(dir, { recursive: true, force: true });
    await pool.query("DELETE FROM public.legal_clearances WHERE opinion = 'inquiry-test'");
    await pool.query("DELETE FROM auth.users WHERE id = $1", [ann]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [sourceId]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [sourceId]);
    await pool.end();
  });

  let callers = 0;
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", rest = "", payload?: object) =>
    app.inject({
      method,
      url: `/v1/me/inquiries${rest}`,
      remoteAddress: `10.2.0.${String((callers += 1) % 250)}`,
      headers: { cookie: `who=${ann}`, origin: WEB },
      ...(payload && { payload }),
    });
  const draft = async (n = 0): Promise<InquiryView> => {
    const answer = await call("POST", "", { sessionId: session, houseId: houses[n] });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<InquiryView>();
  };
  const approve = ({ id, fingerprint }: InquiryView) =>
    call("POST", `/${id}/approve`, { fingerprint });
  const now = async (id: string) => (await call("GET", `/${id}`)).json<InquiryView>();
  const mailer = () => localMailer(dir);
  const sentMails = async (): Promise<Mail[]> => {
    const files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
    return Promise.all(
      files.map(async (name) => JSON.parse(await readFile(path.join(dir, name), "utf8")) as Mail),
    );
  };
  const arrive = async (to: string, text: string, from = `Rent <tanaka@operator.invalid>`) => {
    const mailId = randomUUID();
    const mail = {
      from,
      subject: "Re: お問い合わせ",
      text,
      created_at: new Date().toISOString(),
      authentication: { dkim: "pass" },
    };
    await writeFile(path.join(dir, "inbound", `${mailId}.json`), JSON.stringify(mail));
    await noteReply(pool, settings, { id: mailId, to: [to] });
    return mailId;
  };

  it("goes from draft to a reply whose fee is shown with its sentence", async () => {
    const offer = (await call("GET", `?houseId=${houses[0]}`)).json<InquiriesView>();
    expect(offer).toEqual({ inquiries: [], isOffered: true });
    const first = await draft();
    expect(first).toMatchObject({
      state: "draft",
      subject: "物件のお問い合わせ：テスト荘",
      body: TEXT,
      to: { address: OPERATOR, foundOn: "https://operator.invalid/contact" },
    });
    expect(first.replyTo).toMatch(/^[0-9a-f]{40}@in\.matchi\.invalid$/);

    const body = `${TEXT}\n内見も希望します。`;
    const edited = await call("PUT", `/${first.id}`, { subject: "質問", body });
    // The words shown before the change can't be approved any more.
    expect((await approve(first)).json()).toMatchObject({ error: { code: "INQUIRY_CHANGED" } });
    expect((await approve(edited.json())).json()).toMatchObject({ state: "approved" });

    expect(await send(pool, first.id, mailer())).toBe("sent");
    expect(await sentMails()).toEqual([
      {
        to: OPERATOR,
        replyTo: first.replyTo,
        subject: "質問",
        text: body,
        idempotencyKey: `inquiry-${first.id}`,
      },
    ]);
    expect(await now(first.id)).toMatchObject({ state: "sent", replies: [] });
    expect((await call("PUT", `/${first.id}`, { subject: "x", body: "x" })).statusCode).toBe(409);

    const sentence = "清掃費は33,000円です。";
    const mailId = await arrive(first.replyTo.toUpperCase(), `ありがとうございます。${sentence}`);
    const store = storeIn(path.join(dir, "inbound"));
    await Promise.all([1, 2].map(() => read(pool, { mailId, inquiryId: first.id }, store)));
    // The same address known to somebody else proves nothing about who writes.
    const other = await arrive(first.replyTo, "礼金は0円です。", "x@elsewhere.invalid");
    await read(pool, { mailId: other, inquiryId: first.id }, store);
    const { state, replies } = await now(first.id);
    expect(state).toBe("replied");
    expect(replies).toMatchObject([
      {
        fromOperator: true,
        from: "tanaka@operator.invalid",
        facts: [{ kind: "fee", fee: "cleaning", value: { yen: 33_000 }, sentence }],
      },
      { fromOperator: false, text: "礼金は0円です。", facts: [] },
    ]);
  });

  it("is not sent without approval, after an edit, with a switch off, or without a legal record", async () => {
    const one = await draft();
    const attempt = async (): Promise<string> => {
      expect(await send(pool, one.id, mailer())).toBe("nothing to send");
      expect(await sentMails()).toEqual([]);
      await setLocks({});
      return (await now(one.id)).problem ?? (await now(one.id)).state;
    };
    expect(await attempt()).toBe("draft");

    await approve(one);
    await call("PUT", `/${one.id}`, { subject: one.subject, body: `${one.body}!` });
    expect(await attempt()).toBe("draft");
    await approve(await now(one.id));
    // Also when the words change behind the approval's back.
    await pool.query("UPDATE public.inquiries SET body = 'x' WHERE inquiry_id = $1", [one.id]);
    expect(await attempt()).toBe("changed");

    for (const shut of [
      { send: false },
      { law: ["reply_reading"] },
      { read: false },
      { law: ["inquiry_send"] },
    ]) {
      const ready = await now(one.id);
      expect((await approve(ready)).statusCode).toBe(200);
      await setLocks(shut);
      const answers = [
        await call("GET"),
        await call("POST", "", { sessionId: session, houseId: houses[0] }),
        await call("GET", `/${one.id}`),
        await call("PUT", `/${one.id}`, { subject: "x", body: "x" }),
        await approve(ready),
        await call("DELETE", `/${one.id}`),
      ];
      for (const answer of answers) {
        expect(answer.statusCode, JSON.stringify(shut)).toBe(403);
        expect(answer.body).toContain("INQUIRIES_OFF");
      }
      expect(await attempt()).toBe("switched_off");
    }

    // The operator's address is taken back after the approval.
    await approve(await now(one.id));
    const move = (to: string) =>
      pool.query("UPDATE public.operator_contacts SET found_on = $2 WHERE source_id = $1", [
        sourceId,
        to,
      ]);
    await move("https://elsewhere.invalid/contact");
    expect(await attempt()).toBe("recipient_changed");
    const refused = await call("POST", "", { sessionId: session, houseId: houses[1] });
    expect(refused.json()).toMatchObject({ error: { code: "NO_RECIPIENT" } });
    await move("https://operator.invalid/contact");
  });

  it("reads no reply while either lock on reading is shut", async () => {
    const one = await draft();
    await approve(one);
    await send(pool, one.id, mailer());
    const mailId = await arrive(one.replyTo, "礼金はなしです。");
    for (const shut of [{ read: false }, { law: ["inquiry_send"] }]) {
      await setLocks(shut);
      expect(await read(pool, { mailId, inquiryId: one.id }, {})).toBe("switched off");
      await arrive(one.replyTo, "礼金はなしです。");
    }
    const { rows } = await pool.query(
      "SELECT state FROM public.inquiry_messages WHERE inquiry_id = $1",
      [one.id],
    );
    expect(rows).toEqual([{ state: "waiting" }]);
  });

  it("is sent once when the job runs twice or after a crash, and only so many go out a day", async () => {
    const one = await draft();
    await approve(one);
    const send_ = vi.fn(async () => {});
    await Promise.all([1, 2, 3].map(() => send(pool, one.id, { send: send_ })));
    expect(send_).toHaveBeenCalledTimes(1);

    const two = await draft(1);
    await approve(two);
    const lost = vi.fn(() => Promise.reject(new Error("connection lost")));
    await send(pool, two.id, { send: lost });
    expect((await now(two.id)).state).toBe("sending");
    expect((await approve(two)).statusCode).toBe(409);
    await send(pool, two.id, { send: send_ });
    expect(send_).toHaveBeenCalledTimes(1);

    for (const n of [2, 3, 4]) await approve(await draft(n));
    expect((await approve(await draft(5))).statusCode).toBe(429);
    await pool.query(
      "UPDATE public.inquiries SET state = 'draft', approval_hash = NULL, approved_at = NULL WHERE account_id = $1 AND state = 'approved'",
      [ann],
    );

    // Other people's messages to the same operator count too.
    const others = Array.from({ length: 8 }, () => randomUUID());
    await pool.query(
      `WITH u AS (INSERT INTO auth.users (id, name, email)
         SELECT id, 'Test', id || '@example.com' FROM unnest($1::uuid[]) id RETURNING id)
       INSERT INTO public.inquiries (account_id, home_name, to_address, to_found_on, reply_to,
         subject, body, state, approval_hash, approved_at, tried_at)
       SELECT id, 'x', $2, 'https://operator.invalid', $3 || id, 'x', 'x', 'sent', 'x', now(), now()
       FROM u`,
      [others, OPERATOR, randomBytes(4).toString("hex")],
    );
    expect((await approve(await draft(2))).statusCode).toBe(429);
    await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [others]);
  });
});
