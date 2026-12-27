// Test 10: running a notification job twice sends once.
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { UNKNOWN_FEES } from "@tokyo/shared";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";

import { tellWatchers } from "../jobs/room-opened.js";
import { sendNews } from "../jobs/send-notification.js";
import { prepareQueue } from "../queue.js";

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
