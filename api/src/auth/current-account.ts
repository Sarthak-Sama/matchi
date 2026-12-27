import type { FastifyInstance, FastifyRequest } from "fastify";

import { ApiError } from "../errors.js";

// The person signed in, as a row of auth.users. id is what every account_id column holds.
export interface Account {
  id: string;
  email: string;
  name: string;
}

export interface AccountSessions {
  webOrigin: string;
  cookieName: string;
  accountFor(cookie: string): Promise<Account | null>;
}

declare module "fastify" {
  interface FastifyInstance {
    accountSessions?: AccountSessions;
  }
}

// Without this call, which is how it stays while accounts are off, everybody is anonymous.
export function useAccounts(app: FastifyInstance, sessions: AccountSessions): void {
  app.decorate("accountSessions", sessions);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const asked = new WeakMap<FastifyRequest, Promise<Account | null>>();

async function findAccount(request: FastifyRequest): Promise<Account | null> {
  const sessions = request.server.accountSessions;
  const { cookie, origin } = request.headers;
  if (sessions === undefined || !cookie?.includes(sessions.cookieName)) return null;
  if (!SAFE_METHODS.has(request.method) && origin !== sessions.webOrigin) {
    throw new ApiError(403, "FOREIGN_ORIGIN", "This request did not come from Matchi");
  }
  return sessions.accountFor(cookie);
}

// Who is asking, or null for an anonymous visitor. Read from the session cookie and the database,
// once a request. A change sent with that cookie from any other site is refused.
export function currentAccount(request: FastifyRequest): Promise<Account | null> {
  let account = asked.get(request);
  if (account === undefined) {
    account = findAccount(request);
    asked.set(request, account);
  }
  return account;
}

export async function requireAccount(request: FastifyRequest): Promise<Account> {
  const account = await currentAccount(request);
  if (account === null) throw new ApiError(401, "SIGN_IN_REQUIRED", "Sign in first");
  return account;
}
