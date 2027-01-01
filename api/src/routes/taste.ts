import type { AgentStateView } from "@tokyo/shared";
import { uploadPick } from "@tokyo/shared/server";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import { requireSession, viewerOf } from "../agent/session-guard.js";
import { requireAccount } from "../auth/current-account.js";
import type { Config } from "../config.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { homesFor, withinLimit } from "../homes/entitlements.js";
import { lookAtScreen, pictureFrom, type Picture } from "../homes/read-listing.js";
import {
  UPLOAD_LIMITS,
  deleteUpload,
  findUpload,
  keepUpload,
  type StoredUpload,
} from "../homes/uploads.js";
import { createDirectSessions } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface TasteDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  config: Pick<Config, "ACCOUNTS_ENABLED" | "WORKER_URL" | "WORKER_SECRET">;
}

// With an account the picture is kept and read a little later. Without one it is read at once and
// never written down, so there is no id to ask about.
type UploadAnswer = StoredUpload | { uploadId: null; state: "ready"; view: AgentStateView };

const NOT_A_ROOM =
  "I can’t make out a room in that picture. One of a living room, bedroom or kitchen works best.";

const ParamsSchema = z.object({ id: z.uuid() });
const UploadBodySchema = z
  .object({ sessionId: z.string().min(1).max(100), image: z.string() })
  .strict();
// The picture as base64, with room for the words around it.
const UPLOAD_BODY_BYTES = Math.ceil(UPLOAD_LIMITS.bytes / 3) * 4 + 1000;
const UPLOAD_RATE_LIMIT = { max: 10, timeWindow: "1 minute" };

const uploadNotFound = (): ApiError =>
  new ApiError(404, "UPLOAD_NOT_FOUND", "I can’t find that picture.");

export function registerTasteRoute(app: FastifyInstance, deps: TasteDeps): void {
  const { getRuntime, pool, config } = deps;
  const sessions = createDirectSessions(getRuntime);
  const path = "/v1/taste/uploads";

  const lookNow = async (picture: Picture): Promise<{ z: number[]; words: number[] }> => {
    // A share house's photos may be of a lounge, a kitchen or a bedroom, as these may.
    const reading = await lookAtScreen(config, { shareHouse: true, yearBuilt: null }, [picture]);
    if (reading === null) {
      throw new ApiError(
        503,
        "PICTURES_UNREAD",
        "I can’t read pictures right now. Try again later.",
      );
    }
    const { style, wordScores } = reading;
    if (style === null || wordScores === null) throw new ApiError(422, "NOT_A_ROOM", NOT_A_ROOM);
    return { z: style, words: wordScores };
  };

  app.post(
    path,
    { bodyLimit: UPLOAD_BODY_BYTES, config: { rateLimit: UPLOAD_RATE_LIMIT } },
    async (request): Promise<UploadAnswer> => {
      const homes = await homesFor(getRuntime, request);
      const { sessionId, image } = parseOrThrow(UploadBodySchema, request.body);
      const [runtime, viewer] = await Promise.all([getRuntime(), viewerOf(request)]);
      const session = await requireSession(runtime.sessions, sessionId, viewer);
      const picture = pictureFrom(image, UPLOAD_LIMITS);
      if (picture === null) {
        throw new ApiError(
          400,
          "UNREADABLE_PICTURE",
          "Send a JPEG, PNG or WebP picture of at most 80 KB and 512 pixels a side.",
        );
      }
      const space = await homes.tasteSpace();
      if (space === null) {
        throw new ApiError(503, "STYLE_UNAVAILABLE", "I can’t learn from pictures right now.");
      }
      return withinLimit(request, pool, "taste", async (): Promise<UploadAnswer> => {
        const { accountId } = session;
        // A conversation nobody has claimed can be opened by anyone with its id, so no account's
        // picture is tied to it.
        if (accountId) return keepUpload(pool, { accountId, sessionId }, picture);
        const look = await lookNow(picture);
        const pick = uploadPick(randomUUID(), { space: space.spaceId, ...look });
        const changed = await sessions.mutate(request, sessionId, async ({ engine }) => {
          const result = engine.observe(pick);
          if (!result.ok) throw new ApiError(400, "INVALID_EVIDENCE", result.error.message);
          return {};
        });
        const { view } = changed as { view: AgentStateView };
        return { uploadId: null, state: "ready", view };
      });
    },
  );

  if (!config.ACCOUNTS_ENABLED) return;

  // One's own pictures can be seen to and deleted whatever the plan.
  app.get(`${path}/:id`, async (request): Promise<StoredUpload & { message?: string }> => {
    const account = await requireAccount(request);
    const { id } = parseOrThrow(ParamsSchema, request.params);
    const upload = await findUpload(pool, account.id, id);
    if (upload === null) throw uploadNotFound();
    return upload.state === "failed" ? { ...upload, message: NOT_A_ROOM } : upload;
  });

  app.delete(`${path}/:id`, async (request, reply) => {
    const account = await requireAccount(request);
    const { id } = parseOrThrow(ParamsSchema, request.params);
    if (!(await deleteUpload(pool, account.id, id))) throw uploadNotFound();
    return reply.status(204).send();
  });
}
