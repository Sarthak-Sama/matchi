import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { registerErrorHandler } from "../error-handler.js";
import { addHomes } from "../homes/member-homes.js";
import { testConfig } from "../test-support/fixtures.js";
import { registerAgentHomesRoute } from "./agent-homes.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name or ALLOW_DESTRUCTIVE_TESTS=1.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

// The smallest thing that passes for a JPEG: a size block and an end.
const CROP = Buffer.from("ffd8ffc0000b080010001001011100ffd9", "hex").toString("base64");

describe.skipIf(!isLocal)("uploads against the local database", () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const [mine, theirs]: [string, string] = [randomUUID(), randomUUID()];
  let homeId = "";

  async function app() {
    const server = Fastify();
    await server.register(rateLimit, { max: 100, timeWindow: "1 minute" });
    registerErrorHandler(server);
    const runtime = {
      homes: {},
      sessions: {
        get: (id: string) => Promise.resolve([mine, theirs].includes(id) ? { id } : undefined),
      },
    } as unknown as AgentRuntime;
    await server.register((instance, _opts, done) => {
      registerAgentHomesRoute(instance, {
        getRuntime: () => Promise.resolve(runtime),
        pool,
        config: testConfig(),
      });
      done();
    });
    return server;
  }

  beforeAll(async () => {
    for (const id of [mine, theirs]) {
      await pool.query(
        `INSERT INTO public.agent_sessions (id, state, anchor_times, turns, schema_version)
         VALUES ($1, '{}', '{}', '[]', 1)`,
        [id],
      );
    }
    const { added } = await addHomes(pool, mine, {
      via: "extension",
      sourceUrl: "https://homes.invalid/list",
      seenAt: new Date().toISOString(),
      rooms: [{ rentYen: 80_000, layout: "1K", url: "https://homes.invalid/1" }],
    });
    homeId = added[0]!;
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1::uuid[])", [
      [mine, theirs],
    ]);
    await pool.end();
  });

  it("looks at photos only for the conversation that holds the home", async () => {
    const worker = vi.fn(() => Promise.reject(new Error("no worker")));
    vi.stubGlobal("fetch", worker);
    const server = await app();
    const send = (sessionId: string, path: string, body: object) =>
      server.inject({
        method: "POST",
        url: `/v1/agent/session/${sessionId}/homes/added/${path}`,
        payload: body,
      });
    const photos = { homeId, crops: [CROP] };

    const other = await send(theirs, "photos", photos);
    expect(other.statusCode).toBe(404);
    expect(other.json().error.code).toBe("HOME_NOT_FOUND");
    expect((await send(randomUUID(), "photos", photos)).statusCode).toBe(404);
    expect((await send(randomUUID(), "read", { image: CROP })).statusCode).toBe(404);
    expect(worker).not.toHaveBeenCalled();

    const own = await send(mine, "photos", photos);
    expect(own.json()).toEqual({ state: "unavailable" });
    expect(worker).toHaveBeenCalledTimes(1);

    const text = Buffer.from("<svg/>").toString("base64");
    expect((await send(mine, "photos", { homeId, crops: [text] })).statusCode).toBe(400);
    await server.close();
  });
});
