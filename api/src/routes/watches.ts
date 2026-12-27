import { MAX_WATCHED_HOUSES, type WatchesView } from "@tokyo/shared";
import { isPushEndpoint, liveAdverts } from "@tokyo/shared/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { fileWatches } from "../agent/session-store-pg.js";
import { homeDb, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { homesFor, planOf } from "../homes/entitlements.js";
import {
  alertKeyOf,
  noteVisit,
  saveSubscription,
  stopHouse,
  stopTop3,
  stopWatch,
  watchesOf,
  watchHouse,
  watchTop3,
  type WatchAnswer,
  type WatchConfig,
} from "../homes/watches.js";
import { createDirectSessions } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface WatchesDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  config: WatchConfig;
}

const PUSH_RATE_LIMIT = { max: 20, timeWindow: "1 minute" };

const IdSchema = z.string().regex(/^\d{1,18}$/);
const TOP3 = "top3";
const WatchParamsSchema = z.object({
  houseId: z.union([z.literal(TOP3), IdSchema], "This home can’t be watched."),
});
const WatchIdParamsSchema = z.object({ watchId: IdSchema });

const base64url = (bytes: number) =>
  z
    .string()
    .max(200)
    .refine((text) => {
      return /^[\w-]+=*$/.test(text) && Buffer.from(text, "base64url").length === bytes;
    }, "Not a key a browser makes");
// The messages say what is wrong without repeating the address, which is a secret.
const SubscriptionSchema = z.object({
  endpoint: z.string().refine(isPushEndpoint, "Not a push service Matchi knows"),
  keys: z.object({ p256dh: base64url(65), auth: base64url(16) }),
});

const sessionGone = (): ApiError =>
  new ApiError(404, "SESSION_NOT_FOUND", "This conversation no longer exists.");

const REFUSALS: Record<Exclude<WatchAnswer, "watching">, () => ApiError> = {
  no_session: sessionGone,
  unknown_home: () => new ApiError(404, "HOME_NOT_FOUND", "I can’t find that home any more."),
  too_many: () =>
    new ApiError(
      409,
      "TOO_MANY_WATCHES",
      `I can watch ${String(MAX_WATCHED_HOUSES)} houses at once. Stop watching one first.`,
    ),
};

export function registerWatchesRoute(app: FastifyInstance, deps: WatchesDeps): void {
  const { pool, config } = deps;
  const sessions = createDirectSessions(deps.getRuntime);
  const path = "/v1/agent/session/:id/homes/watches";

  const opened = async (request: FastifyRequest) => {
    const { session } = await sessions.sessionFor(request);
    return { session, homes: await homesFor(deps.getRuntime, request) };
  };

  // Someone whose plan has ended can still stop a watch, and is told nothing more.
  const stopped = async (
    request: FastifyRequest,
    reply: FastifyReply,
    stop: (sessionId: string) => Promise<unknown>,
  ): Promise<WatchesView | undefined> => {
    const { homes: isOn } = await planOf(request);
    const { session } = isOn ? await opened(request) : await sessions.sessionFor(request);
    await stop(session.id);
    return isOn ? watchesOf(pool, config, session.id) : reply.status(204).send();
  };

  app.get(path, async (request): Promise<WatchesView> => {
    const { session } = await opened(request);
    await noteVisit(pool, session.id);
    return watchesOf(pool, config, session.id);
  });

  app.put(`${path}/:houseId`, async (request): Promise<WatchesView> => {
    const { houseId } = parseOrThrow(WatchParamsSchema, request.params);
    const { session, homes } = await opened(request);
    let answer: WatchAnswer;
    if (houseId === TOP3) {
      const picks = (await homes.open(session)).ranking.recommend().shortlist;
      // A home the person handed over has another kind of id, and is never looked up.
      const rooms = picks.flatMap((home) => home.roomIds).filter((id) => /^\d+$/.test(id));
      const seen = await liveAdverts(homeDb(pool), rooms);
      answer = await watchTop3(
        pool,
        session.id,
        seen.map(({ advert }) => advert),
      );
    } else {
      answer = await watchHouse(pool, config, session.id, houseId);
    }
    if (answer !== "watching") throw REFUSALS[answer]();
    await fileWatches(pool, session.id);
    return watchesOf(pool, config, session.id);
  });

  app.delete(`${path}/:houseId`, async (request, reply) => {
    const { houseId } = parseOrThrow(WatchParamsSchema, request.params);
    return stopped(request, reply, (id) =>
      houseId === TOP3 ? stopTop3(pool, id) : stopHouse(pool, id, houseId),
    );
  });

  // For a house its site no longer shows, which has no house id left to name it by.
  app.delete(`${path}/by-id/:watchId`, async (request, reply) => {
    const { watchId } = parseOrThrow(WatchIdParamsSchema, request.params);
    return stopped(request, reply, (id) => stopWatch(pool, id, watchId));
  });

  app.post(
    "/v1/agent/session/:id/push",
    { config: { rateLimit: PUSH_RATE_LIMIT } },
    async (request, reply) => {
      const { session } = await opened(request);
      if (alertKeyOf(config) === null) {
        throw new ApiError(403, "ALERTS_NOT_AVAILABLE", "Alerts aren’t available here.");
      }
      const subscription = parseOrThrow(SubscriptionSchema, request.body);
      if (!(await saveSubscription(pool, session.id, subscription))) {
        throw new ApiError(409, "NOTHING_WATCHED", "Watch a home first.");
      }
      return reply.status(204).send();
    },
  );
}
