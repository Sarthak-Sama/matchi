import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import { Pool } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { ApiError } from "../application.js";
import type { DbPool } from "../db.js";
import { registerAgentRetentionRoute } from "./agent-retention.js";

function build(pool: DbPool, cronSecret: string | undefined) {
  const app = Fastify();
  app.setErrorHandler((err: Error, _req, reply) => {
    const e = err instanceof ApiError ? err : null;
    void reply
      .status(e?.statusCode ?? 500)
      .send({ error: { code: e?.code ?? "INTERNAL_ERROR", message: err.message } });
  });
  registerAgentRetentionRoute(app, { pool, cronSecret });
  return app;
}

describe("cleanup cron route", () => {
  const query = vi.fn(async () => ({ rows: [{ deleted: 3 }] }));
  const app = build({ query }, "s3cret");

  it("refuses a call without the secret and runs nothing", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/agent/cleanup" })).statusCode).toBe(401);
    const wrong = await app.inject({
      method: "GET",
      url: "/v1/agent/cleanup",
      headers: { authorization: "Bearer nope" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("returns the number of deleted sessions with the secret, and is off when none is configured", async () => {
    const ok = await app.inject({
      method: "GET",
      url: "/v1/agent/cleanup",
      headers: { authorization: "Bearer s3cret" },
    });
    expect(ok.json()).toEqual({ deleted: 3 });
    const off = await build({ query }, undefined).inject({
      method: "GET",
      url: "/v1/agent/cleanup",
    });
    expect(off.statusCode).toBe(503);
    expect(off.json().error.code).toBe("CLEANUP_NOT_CONFIGURED");
  });
});

// Writes and deletes its own rows (migrations 0019, 0020, 0038). Runs only against a local database.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

describe.skipIf(!isLocal)("DELETE /v1/agent/sessions/:id against the local database", () => {
  const pool = new Pool({ connectionString: url, max: 2 });
  const mine = randomUUID();
  const other = randomUUID();
  afterAll(async () => {
    await pool.query("DELETE FROM public.agent_sessions WHERE id = ANY($1::uuid[])", [
      [mine, other],
    ]);
    await pool.query("DELETE FROM public.session_outcomes WHERE session_id = ANY($1::uuid[])", [
      [mine, other],
    ]);
    await pool.query("DELETE FROM public.agent_events WHERE session_id = ANY($1::uuid[])", [
      [mine, other],
    ]);
    await pool.end();
  });

  const countRows = async (id: string) => {
    const counts = await Promise.all(
      [
        ["agent_sessions", "id"],
        ["session_outcomes", "session_id"],
        ["agent_events", "session_id"],
      ].map(async ([table, column]) => {
        const r = await pool.query(
          `SELECT count(*)::int AS n FROM public.${table!} WHERE ${column!} = $1`,
          [id],
        );
        return (r.rows[0] as { n: number }).n;
      }),
    );
    return counts;
  };

  it("removes the session, outcome and events of that session only", async () => {
    for (const id of [mine, other]) {
      await pool.query("INSERT INTO public.agent_sessions (id, state) VALUES ($1, '{}')", [id]);
      await pool.query(
        "INSERT INTO public.session_outcomes (session_id, profile, evidence, engine_seed) VALUES ($1, '{}', '[]', 1)",
        [id],
      );
      await pool.query(
        "INSERT INTO public.agent_events (session_id, kind, payload) VALUES ($1, 'turn', '{}')",
        [id],
      );
    }
    const app = build(pool, undefined);

    const first = await app.inject({ method: "DELETE", url: `/v1/agent/sessions/${mine}` });
    expect(first.statusCode).toBe(204);
    expect(await countRows(mine)).toEqual([0, 0, 0]);
    expect(await countRows(other)).toEqual([1, 1, 1]);

    expect(
      (await app.inject({ method: "DELETE", url: `/v1/agent/sessions/${mine}` })).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "DELETE", url: "/v1/agent/sessions/not-a-uuid" })).statusCode,
    ).toBe(400);
  });

  it("deletes nothing while a turn holds the session's lease", async () => {
    await pool.query(
      "INSERT INTO public.agent_sessions (id, state, lease_until) VALUES ($1, '{}', now() + interval '1 minute')",
      [mine],
    );
    await pool.query(
      "INSERT INTO public.agent_events (session_id, kind, payload) VALUES ($1, 'turn', '{}')",
      [mine],
    );
    const app = build(pool, undefined);

    const busy = await app.inject({ method: "DELETE", url: `/v1/agent/sessions/${mine}` });
    expect(busy.statusCode).toBe(409);
    expect(await countRows(mine)).toEqual([1, 0, 1]);

    await pool.query("UPDATE public.agent_sessions SET lease_until = NULL WHERE id = $1", [mine]);
    expect(
      (await app.inject({ method: "DELETE", url: `/v1/agent/sessions/${mine}` })).statusCode,
    ).toBe(204);
    expect(await countRows(mine)).toEqual([0, 0, 0]);
  });
});
