import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, expect, it } from "vitest";

import { useAccounts } from "../auth/current-account.js";
import { registerErrorHandler } from "../error-handler.js";
import { registerMemoriesRoute } from "./memories.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name or ALLOW_DESTRUCTIVE_TESTS=1.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const WEB = "http://localhost:3000";
const pool = new Pool({ connectionString: url, max: 2 });
afterAll(() => pool.end());

it.skipIf(!isLocal)("never shows or forgets another account's memory", async () => {
  const addUser = async (): Promise<string> => {
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO auth.users (name, email) VALUES ('', $1) RETURNING id",
      [`${randomUUID()}@example.com`],
    );
    return rows[0]!.id;
  };
  const [owner, other] = [await addUser(), await addUser()];
  const item = { kind: "profile", profile: { budget: { value: 90000, firm: true } } };
  const { rows } = await pool.query<{ memory_id: string }>(
    `INSERT INTO public.memories (account_id, item, item_key) VALUES ($1, $2, 'profile:budget')
     RETURNING memory_id`,
    [owner, JSON.stringify(item)],
  );
  const id = rows[0]!.memory_id;

  const app = Fastify();
  registerErrorHandler(app);
  useAccounts(app, {
    webOrigin: WEB,
    cookieName: "who",
    accountFor: (cookie) =>
      Promise.resolve({ id: cookie.replace("who=", ""), email: "", name: "" }),
  });
  registerMemoriesRoute(app, { pool });
  const ask = (method: "GET" | "DELETE", path: string, account?: string) =>
    app.inject({
      method,
      url: path,
      headers: { origin: WEB, ...(account ? { cookie: `who=${account}` } : {}) },
    });
  const listOf = async (account: string) =>
    (await ask("GET", "/v1/me/memories", account)).json<{ memories: unknown[] }>().memories;

  expect((await ask("GET", "/v1/me/memories")).statusCode).toBe(401);
  expect(await listOf(other)).toEqual([]);
  expect((await ask("DELETE", `/v1/me/memories/${id}`, other)).statusCode).toBe(404);
  expect(await listOf(owner)).toMatchObject([{ id, words: "Rent of at most ¥90,000 a month" }]);
  expect((await ask("DELETE", `/v1/me/memories/${id}`, owner)).statusCode).toBe(204);
  expect(await listOf(owner)).toEqual([]);

  await pool.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [[owner, other]]);
  await app.close();
});
