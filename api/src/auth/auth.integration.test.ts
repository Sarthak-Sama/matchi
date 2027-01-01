import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, expect, it } from "vitest";

import { registerErrorHandler } from "../error-handler.js";
import { testConfig } from "../test-support/fixtures.js";
import { createAuth, registerAuthRoutes } from "./auth.js";
import { currentAccount, useAccounts } from "./current-account.js";

// Needs a local DATABASE_URL; the vitest guard also requires a _test database name or ALLOW_DESTRUCTIVE_TESTS=1.
const url = process.env["DATABASE_URL"] ?? "";
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);

const WEB = "http://localhost:3000";
const pool = new Pool({ connectionString: url, max: 2 });
afterAll(() => pool.end());

it.skipIf(!isLocal)(
  "signs in once per link, only from and to the site, until deleted",
  async () => {
    const config = testConfig({
      CORS_ORIGIN: WEB,
      API_BASE_URL: "http://localhost:4000",
      AUTH_SECRET: randomUUID() + randomUUID(),
    });
    const email = `${randomUUID()}@example.com`;
    const sent: string[] = [];
    const mailer = {
      send: (mail: { text: string }) => {
        sent.push(/http:\S+/.exec(mail.text)?.[0] ?? "");
        return Promise.resolve();
      },
    };
    const app = Fastify();
    registerErrorHandler(app);
    const auth = createAuth({ config, pool, mailer, log: app.log });
    useAccounts(app, auth);
    registerAuthRoutes(app, auth, config);
    app.get("/who", async (request) => ({ account: await currentAccount(request) }));
    app.post("/who", async (request) => ({ account: await currentAccount(request) }));

    // Another network address each run, so the hourly limit never meets an earlier run.
    const remoteAddress = `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 254) + 1).join(".")}`;
    const ask = (callbackURL: string, origin = WEB) =>
      app.inject({
        method: "POST",
        url: "/v1/auth/sign-in/magic-link",
        headers: { origin },
        payload: { email, callbackURL },
        remoteAddress,
      });
    // The emailed link only leads to a page. Its button makes this request.
    const open = (link: string) => {
      const [page, token = ""] = link.split("#token=");
      expect(page).toBe(`${WEB}/sign-in/link`);
      const query = new URLSearchParams({
        token: decodeURIComponent(token),
        callbackURL: `${WEB}/agent`,
        errorCallbackURL: `${WEB}/sign-in`,
      });
      return app.inject({ url: `/v1/auth/magic-link/verify?${query.toString()}`, remoteAddress });
    };

    expect((await ask("https://evil.example/")).statusCode).toBe(403);
    expect((await ask("/agent", "https://evil.example")).statusCode).toBe(403);
    expect(sent).toEqual([]);

    await ask("/agent");
    const first = await open(sent[0] ?? "");
    expect(first.headers.location).toBe(`${WEB}/agent`);
    const [cookie] = first.cookies;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    const second = await open(sent[0] ?? "");
    expect(second.headers.location).toContain(`${WEB}/sign-in?error=`);
    expect(second.cookies).toEqual([]);

    await ask("/agent");
    await pool.query(
      "UPDATE auth.verifications SET expires_at = now() - interval '1 second' WHERE value LIKE $1",
      [`%${email}%`],
    );
    expect((await open(sent[1] ?? "")).cookies).toEqual([]);

    const headers = { cookie: `${cookie?.name ?? ""}=${encodeURIComponent(cookie?.value ?? "")}` };
    const who = (method: "GET" | "POST", origin = WEB) =>
      app.inject({ method, url: "/who", headers: { ...headers, origin } });
    expect((await who("POST")).json()).toMatchObject({ account: { email } });
    expect((await who("POST", "https://evil.example")).statusCode).toBe(403);
    await pool.query("DELETE FROM auth.users WHERE email = $1", [email]);
    expect((await who("GET")).json()).toEqual({ account: null });
    await app.close();
  },
);
