import type { SavedHomesView } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { requireAccount } from "../auth/current-account.js";
import type { DbPool } from "../db.js";
import { homesFor } from "../homes/entitlements.js";
import { savedHomes } from "../homes/saved.js";
import { createDirectSessions } from "./lib/direct-session.js";

export interface SavedDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
}

export function registerSavedRoute(app: FastifyInstance, { getRuntime, pool }: SavedDeps): void {
  const sessions = createDirectSessions(getRuntime);

  // Without an account: a browser asks about each conversation it holds the id of.
  app.get("/v1/agent/session/:id/homes/saved", async (request): Promise<SavedHomesView> => {
    const homes = await homesFor(getRuntime, request);
    const { session } = await sessions.sessionFor(request);
    return savedHomes(pool, homes, { sessionId: session.id });
  });
}

export function registerMySavedRoute(app: FastifyInstance, { getRuntime, pool }: SavedDeps): void {
  app.get("/v1/me/saved", async (request): Promise<SavedHomesView> => {
    const account = await requireAccount(request);
    const homes = await homesFor(getRuntime, request);
    return savedHomes(pool, homes, { accountId: account.id });
  });
}
