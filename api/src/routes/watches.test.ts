import { randomBytes, randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { registerErrorHandler } from "../error-handler.js";
import { registerWatchesRoute } from "./watches.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

describe.skipIf(!isLocal)("who may see and change a watch", () => {
  const pool = new Pool({ connectionString: url, max: 4 });
  const sourceId = `watches-${randomUUID().slice(0, 8)}`;
  const mine: string = randomUUID();
  const theirs: string = randomUUID();
  const app = Fastify();
  let houseId = "";

  beforeAll(async () => {
    registerErrorHandler(app);
    registerWatchesRoute(app, {
      pool,
      config: { ALERTS_ENABLED: true, HOMES_SAMPLE: false, VAPID_PUBLIC_KEY: "k".repeat(87) },
      getRuntime: () =>
        Promise.resolve({
          sessions: {
            get: (id: string) => Promise.resolve([mine, theirs].includes(id) ? { id } : undefined),
          },
          homes: {
            open: () => Promise.resolve({ ranking: { recommend: () => ({ shortlist: [] }) } }),
          },
        } as unknown as AgentRuntime),
    });
    await pool.query(
      `INSERT INTO public.listing_sources (source_id, name, url, kind, door, permission, enabled)
       VALUES ($1, 'Watch', 'https://homes.invalid', 'owner', 'stored', 'terms_allow', true)`,
      [sourceId],
    );
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.houses (source_id, source_key, operator, name_ja, url, home_type)
       VALUES ($1, '/a', 'Test', 'テスト', 'https://homes.invalid/a', 'share_house')
       RETURNING house_id::text AS id`,
      [sourceId],
    );
    houseId = rows[0]!.id;
    for (const id of [mine, theirs]) {
      await pool.query("INSERT INTO public.agent_sessions (id, state) VALUES ($1, '{}')", [id]);
    }
  });

  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1::uuid[])", [
      [mine, theirs],
    ]);
    await pool.query("DELETE FROM public.houses WHERE source_id = $1", [sourceId]);
    await pool.query("DELETE FROM public.listing_sources WHERE source_id = $1", [sourceId]);
    await pool.end();
  });

  const call = (method: "GET" | "PUT" | "DELETE" | "POST", path: string, payload?: object) =>
    app.inject({ method, url: `/v1/agent/session/${path}`, ...(payload ? { payload } : {}) });
  const browser = (endpoint: string) => ({
    endpoint,
    keys: {
      p256dh: randomBytes(65).toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  });
  const secret = "https://fcm.googleapis.com/fcm/send/secret-address";

  it("keeps a watch and its browser to the conversation that made them", async () => {
    for (const { method, path } of [
      { method: "GET", path: "homes/watches" },
      { method: "PUT", path: `homes/watches/${houseId}` },
      { method: "PUT", path: "homes/watches/top3" },
      { method: "DELETE", path: `homes/watches/${houseId}` },
      { method: "DELETE", path: "homes/watches/by-id/1" },
      { method: "POST", path: "push" },
    ] as const) {
      const answer = await call(method, `${randomUUID()}/${path}`);
      expect(answer.statusCode, `${method} ${path}`).toBe(404);
    }

    const watching = (await call("PUT", `${mine}/homes/watches/${houseId}`)).json();
    expect(watching.houses).toHaveLength(1);
    expect((await call("POST", `${mine}/push`, browser(secret))).statusCode).toBe(204);
    // Nobody can be alerted who watches nothing.
    expect((await call("POST", `${theirs}/push`, browser(secret))).statusCode).toBe(409);

    const { watchId } = watching.houses[0];
    await call("DELETE", `${theirs}/homes/watches/${houseId}`);
    await call("DELETE", `${theirs}/homes/watches/by-id/${watchId}`);
    expect((await call("GET", `${theirs}/homes/watches`)).json().houses).toEqual([]);
    const seen = await call("GET", `${mine}/homes/watches`);
    expect(seen.json().houses).toHaveLength(1);
    expect(seen.body).not.toContain("secret-address");

    await call("DELETE", `${mine}/homes/watches/${houseId}`);
    const { rows } = await pool.query(
      "SELECT 1 FROM public.push_subscriptions WHERE session_id = $1",
      [mine],
    );
    expect(rows).toEqual([]);
  });

  it("takes only the addresses of known push services", async () => {
    await call("PUT", `${mine}/homes/watches/top3`);
    for (const address of [
      "http://fcm.googleapis.com/fcm/send/a",
      "https://127.0.0.1/a",
      "https://fcm.googleapis.com:8443/a",
      "https://fcm.googleapis.com@evil.invalid/a",
      "https://fcm.googleapis.com.evil.invalid/a",
      "https://evilpush.apple.com/a",
    ]) {
      const answer = await call("POST", `${mine}/push`, browser(address));
      expect(answer.statusCode, address).toBe(400);
      expect(answer.body).not.toContain(address);
    }
  });
});
