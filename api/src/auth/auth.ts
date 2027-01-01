import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import { magicLink } from "better-auth/plugins/magic-link";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PostgresDialect } from "kysely";
import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";

import type { Mailer } from "@tokyo/shared/server";

import type { Config } from "../config.js";
import { rowsOf, type DbPool } from "../db.js";
import { parseOrThrow } from "../routes/lib/validation.js";
import type { Account, AccountSessions } from "./current-account.js";

const BASE_PATH = "/v1/auth";
const COOKIE_PREFIX = "matchi";
// Set here from the connection on every request, so a caller cannot choose it.
const IP_HEADER = "x-matchi-client-ip";

const DAY_SECONDS = 86_400;
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;
const HOUR_SECONDS = 3600;
const LINKS_PER_IP_PER_HOUR = 20;
const LINKS_PER_ADDRESS_PER_HOUR = 5;

export interface AuthDeps {
  config: Config;
  pool: DbPool;
  mailer: Mailer;
  log: FastifyBaseLogger;
}

export interface Auth extends AccountSessions {
  handler(request: Request): Promise<Response>;
}

// The library puts addresses and links in its messages after a colon, and in its extra arguments.
function quietLogger(log: FastifyBaseLogger) {
  return (level: "debug" | "info" | "warn" | "error", message: unknown, ...rest: unknown[]) => {
    const failure = [message, ...rest].find((part) => part instanceof Error);
    const code = (failure as { code?: unknown } | undefined)?.code;
    const text = typeof message === "string" ? message.split(":")[0] : "";
    log[level]({ failure: failure?.name, code }, `sign-in: ${text || "failed"}`);
  };
}

// Counts in one statement, so requests at the same moment cannot all slip under the limit.
async function underAddressLimit(pool: DbPool, secret: string, email: string): Promise<boolean> {
  const key = `mail:${createHmac("sha256", secret).update(email).digest("hex")}`;
  const now = Date.now();
  const [row] = await rowsOf<{ count: number }>(
    pool,
    `INSERT INTO auth.rate_limits AS r (key, count, last_request) VALUES ($1, 1, $2::bigint)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN r.last_request <= $3::bigint THEN 1 ELSE r.count + 1 END,
       last_request = CASE WHEN r.last_request <= $3::bigint THEN $2::bigint ELSE r.last_request END
     RETURNING count`,
    [key, now, now - HOUR_SECONDS * 1000],
  );
  return row !== undefined && row.count <= LINKS_PER_ADDRESS_PER_HOUR;
}

const signInText = (url: string): string =>
  `Open this link to sign in to Matchi. It works once, for ${String(LINK_MINUTES)} minutes.

${url}

If you didn't ask for it, you can ignore this email.`;

export function createAuth({ config, pool, mailer, log }: AuthDeps): Auth {
  const { AUTH_SECRET: secret, API_BASE_URL: apiOrigin, CORS_ORIGIN: webOrigin } = config;
  if (secret === undefined || apiOrigin === undefined) {
    throw new Error("Accounts need AUTH_SECRET and API_BASE_URL");
  }
  const domain = config.AUTH_COOKIE_DOMAIN;
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;

  const sendMagicLink = async ({
    email,
    token,
  }: {
    email: string;
    token: string;
  }): Promise<void> => {
    // The answer is the same either way, so nobody learns that somebody else has been asking.
    if (!(await underAddressLimit(pool, secret, email))) return;
    // Mail scanners open links, which would use this one up, so it leads to a page with a button. What
    // follows the # never reaches a server or its logs.
    const url = `${webOrigin}/sign-in/link#token=${encodeURIComponent(token)}`;
    try {
      await mailer.send({ to: email, subject: "Sign in to Matchi", text: signInText(url) });
    } catch (error) {
      log.error(
        { reason: error instanceof Error ? error.message : "unknown" },
        "sign-in email failed",
      );
      throw new APIError("SERVICE_UNAVAILABLE", {
        code: "MAIL_FAILED",
        message: "The email couldn't be sent. Try again in a minute.",
      });
    }
  };

  const auth = betterAuth({
    appName: "Matchi",
    baseURL: apiOrigin,
    basePath: BASE_PATH,
    secret,
    trustedOrigins: [webOrigin],
    database: {
      dialect: new PostgresDialect({ pool: pool as Pool }),
      type: "postgres",
      schemaName: "auth",
      transaction: true,
    },
    telemetry: { enabled: false },
    logger: { log: quietLogger(log) },
    onAPIError: { errorURL: `${webOrigin}/sign-in` },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
    },
    session: {
      modelName: "sessions",
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      expiresIn: SESSION_DAYS * DAY_SECONDS,
      updateAge: DAY_SECONDS,
      // Every request asks the database, so signing out or deleting an account works at once.
      cookieCache: { enabled: false },
    },
    account: {
      modelName: "accounts",
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      updateAccountOnSignIn: false,
    },
    verification: {
      modelName: "verifications",
      fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
    },
    databaseHooks: {
      account: {
        create: {
          before: (account) =>
            Promise.resolve({
              data: { ...account, accessToken: null, refreshToken: null, idToken: null },
            }),
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rate_limits",
      fields: { lastRequest: "last_request" },
    },
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: apiOrigin.startsWith("https:"),
      ...(domain !== undefined && { crossSubDomainCookies: { enabled: true, domain } }),
      // Said out loud because the library drops both checks when NODE_ENV is "test".
      disableOriginCheck: false,
      disableCSRFCheck: false,
      ipAddress: { ipAddressHeaders: [IP_HEADER] },
      database: { generateId: "uuid" },
    },
    ...(clientId !== undefined &&
      clientSecret !== undefined && { socialProviders: { google: { clientId, clientSecret } } }),
    plugins: [
      magicLink({
        expiresIn: LINK_MINUTES * 60,
        storeToken: "hashed",
        rateLimit: { window: HOUR_SECONDS, max: LINKS_PER_IP_PER_HOUR },
        sendMagicLink,
      }),
      passkey({
        rpID: domain ?? new URL(webOrigin).hostname,
        rpName: "Matchi",
        origin: webOrigin,
        schema: {
          passkey: {
            modelName: "passkeys",
            fields: {
              userId: "user_id",
              publicKey: "public_key",
              credentialID: "credential_id",
              deviceType: "device_type",
              backedUp: "backed_up",
              createdAt: "created_at",
            },
          },
        },
      }),
    ],
  });

  return {
    webOrigin,
    cookieName: `${COOKIE_PREFIX}.session_token`,
    handler: (request) => auth.handler(request),
    async accountFor(cookie): Promise<Account | null> {
      const found = await auth.api.getSession({
        headers: new Headers({ cookie }),
        // Our own routes cannot pass a renewed cookie on, so only /v1/auth/get-session renews it.
        query: { disableRefresh: true },
      });
      return found && { id: found.user.id, email: found.user.email, name: found.user.name };
    },
  };
}

const returnAddress = z.string().max(2000).optional();
const returnAddresses = {
  callbackURL: returnAddress,
  newUserCallbackURL: returnAddress,
  errorCallbackURL: returnAddress,
};
// These drop what the library would also take from a caller: a name for somebody else's new
// account, or extra Google permissions.
const EmailBody = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  ...returnAddresses,
});
const GoogleBody = z.object({ provider: z.literal("google"), ...returnAddresses });

// The library reads a path as one on the API, but people return to the site. Anything that is not
// a plain path is left for it to check against the trusted origins.
function onSite(webOrigin: string, address: string | undefined): string | undefined {
  const isPath = address !== undefined && /^\/(?![/\\])/.test(address);
  return isPath ? `${webOrigin}${address}` : address;
}

const signInBody =
  (schema: typeof EmailBody | typeof GoogleBody) => (body: unknown, web: string) => {
    const parsed = parseOrThrow<z.infer<typeof EmailBody> | z.infer<typeof GoogleBody>>(
      schema,
      body,
    );
    return {
      ...parsed,
      callbackURL: onSite(web, parsed.callbackURL ?? "/"),
      newUserCallbackURL: onSite(web, parsed.newUserCallbackURL),
      errorCallbackURL: onSite(web, parsed.errorCallbackURL ?? "/sign-in"),
    };
  };

type ReadBody = (body: unknown, webOrigin: string) => unknown;
interface AuthRoute {
  method: "GET" | "POST";
  path: string;
  readBody?: ReadBody;
}

// Only what Matchi uses. The library has many more, and none of those answer.
const ROUTES: readonly AuthRoute[] = [
  { method: "POST", path: "/sign-in/magic-link", readBody: signInBody(EmailBody) },
  { method: "GET", path: "/magic-link/verify" },
  { method: "GET", path: "/get-session" },
  { method: "POST", path: "/sign-out" },
  { method: "POST", path: "/revoke-other-sessions" },
  { method: "GET", path: "/passkey/generate-register-options" },
  { method: "POST", path: "/passkey/verify-registration" },
  { method: "GET", path: "/passkey/generate-authenticate-options" },
  { method: "POST", path: "/passkey/verify-authentication" },
  { method: "GET", path: "/passkey/list-user-passkeys" },
  { method: "POST", path: "/passkey/delete-passkey" },
];
const GOOGLE_ROUTES: readonly AuthRoute[] = [
  { method: "POST", path: "/sign-in/social", readBody: signInBody(GoogleBody) },
  { method: "GET", path: "/callback/google" },
];

function toWebRequest(request: FastifyRequest, apiOrigin: string, body: unknown): Request {
  const headers = fromNodeHeaders(request.headers);
  headers.set(IP_HEADER, request.ip);
  // The body below is always written as JSON, also for a request that had none, like signing out.
  if (request.method === "POST") headers.set("content-type", "application/json");
  return new Request(new URL(request.url, apiOrigin), {
    method: request.method,
    headers,
    ...(request.method === "POST" && { body: JSON.stringify(body ?? {}) }),
  });
}

async function sendWebResponse(reply: FastifyReply, response: Response): Promise<FastifyReply> {
  reply.status(response.status);
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie") reply.header(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header("set-cookie", cookies);
  reply.header("cache-control", "no-store");
  return reply.send(await response.text());
}

// The address of a sign-in link is a key, so the log leaves out everything after the "?".
const logSerializers = {
  req: (request: FastifyRequest): string =>
    `${request.method} ${request.url.split("?")[0] ?? ""} from ${request.ip}`,
};

export function registerAuthRoutes(app: FastifyInstance, auth: Auth, config: Config): void {
  const apiOrigin = config.API_BASE_URL ?? "";
  const routes = config.GOOGLE_CLIENT_ID === undefined ? ROUTES : [...ROUTES, ...GOOGLE_ROUTES];
  void app.register(
    (instance, _opts, done) => {
      for (const { method, path, readBody } of routes) {
        instance.route({
          method,
          url: `${BASE_PATH}${path}`,
          handler: async (request, reply) => {
            const body = readBody ? readBody(request.body, auth.webOrigin) : request.body;
            const response = await auth.handler(toWebRequest(request, apiOrigin, body));
            return sendWebResponse(reply, response);
          },
        });
      }
      done();
    },
    { logSerializers },
  );
}
