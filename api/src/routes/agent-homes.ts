import { FactKeySchema, RejectReasonSchema } from "@tokyo/shared";
import type { AgentStateView, DoorsView, HomeDetail, HomeSession } from "@tokyo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { AgentSession } from "../agent/session.js";
import {
  HomeSortSchema,
  currentStyleSpace,
  evidenceFromAnswer,
  homeFilter,
  isUnknownHome,
} from "../agent/tool-homes.js";
import type { HomeAnswer } from "../agent/tool-homes.js";
import { ToolFailure } from "../agent/tool-types.js";
import type { Config } from "../config.js";
import type { DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { briefWithWards, doorsFor } from "../homes/doors.js";
import { addHomes, listMemberHomes } from "../homes/member-homes.js";
import type { HomesPage, HomesService } from "../homes/service.js";
import { IdParamsSchema, createDirectSessions, viewOf } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentHomesDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  config: Pick<Config, "EXTENSION_ENABLED" | "PASTE_ENABLED">;
}

const HOMES_PER_PAGE = 20;

const HouseIdSchema = z.string().min(1).max(100);
const HouseParamsSchema = z.object({ id: z.string().min(1), houseId: HouseIdSchema });
const JudgedSchema = {
  houseId: HouseIdSchema,
  over: z.array(HouseIdSchema).min(1).max(5).optional(),
};
// Ids only: the numbers behind a home always come from the server.
const EvidenceBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choose"), ...JudgedSchema }).strict(),
  z
    .object({ kind: z.literal("reject"), ...JudgedSchema, reason: RejectReasonSchema.optional() })
    .strict(),
  z
    .object({
      kind: z.literal("word"),
      word: z.string().trim().min(1).max(60),
      sign: z.union([z.literal(1), z.literal(-1)]),
    })
    .strict(),
]);
function answerFrom(body: z.output<typeof EvidenceBodySchema>): HomeAnswer {
  if (body.kind === "word") return { kind: "style_word", word: body.word, sign: body.sign };
  const { houseId, ...answer } = body;
  return { ...answer, home_id: houseId };
}

const FiltersSchema = z.array(z.union([FactKeySchema, z.literal("confirmed_today")])).max(30);
const ListQuerySchema = z.object({
  sort: HomeSortSchema.default("best"),
  only: z
    .string()
    .max(1000)
    .default("")
    .transform((text) => text.split(",").filter((part) => part !== ""))
    .pipe(FiltersSchema),
  from: z.coerce.number().int().nonnegative().max(1_000_000).default(0),
});
const AddedBodySchema = z.looseObject({
  via: z.string(),
  sourceUrl: z.string().nullable(),
  rooms: z.array(z.unknown()),
});
const LinkedRoomSchema = z.object({ url: z.string() });

function homesOf(runtime: AgentRuntime): HomesService {
  if (runtime.homes) return runtime.homes;
  throw new ApiError(403, "HOMES_DISABLED", "Home search is turned off.");
}

const homeNotFound = (): ApiError =>
  new ApiError(404, "HOME_NOT_FOUND", "This conversation has no such home.");

// What the shared home code throws, as an answer the page can show.
function asApiError(err: unknown): unknown {
  if (isUnknownHome(err)) return homeNotFound();
  if (err instanceof ToolFailure) return new ApiError(400, "VALIDATION_ERROR", err.message);
  return err;
}

export function likedWards(session: AgentSession, runtime: AgentRuntime): string[] {
  const { areas, areaIndex } = runtime.features;
  const { evidence } = session.engine.snapshot();
  const liked = evidence.flatMap((item) => (item.type === "like_area" ? [item.area] : []));
  const ranked = evidence.length > 0 ? shortlistedAreas(session) : [];
  const wards = [...liked, ...ranked].flatMap((id) => {
    const at = areaIndex.get(id);
    return at === undefined ? [] : [areas[at]!.ward_code];
  });
  return [...new Set(wards)];
}

function shortlistedAreas({ engine }: AgentSession): string[] {
  try {
    return engine.recommend().shortlist.map((area) => area.localityId);
  } catch {
    // Without a commute or a budget there is no ranking of areas to go by.
    return [];
  }
}

interface AddedRank {
  // As the browser sent it, so it finds the link again.
  url: string;
  rank: number;
  // The home on the page: another advert's, when the two are one home.
  houseId: string;
}

async function ranksOf(
  pool: DbPool,
  session: AgentSession,
  ranking: HomeSession,
  added: readonly string[],
  body: z.output<typeof AddedBodySchema>,
): Promise<AddedRank[]> {
  const sent = new Set(
    body.rooms.flatMap((room) => {
      const linked = LinkedRoomSchema.safeParse(room);
      return linked.success ? [linked.data.url] : [];
    }),
  );
  // A home's own page may not link to itself.
  if (body.rooms.length === 1 && body.sourceUrl !== null) sent.add(body.sourceUrl);
  const mine = new Set(added);
  const homes = await listMemberHomes(pool, session.id);
  return homes.flatMap(({ id, house }) => {
    if (!mine.has(id) || !sent.has(house.url)) return [];
    const standing = ranking.whyNot(id);
    if (!("rank" in standing)) return [];
    const { rank } = standing;
    const [row] = ranking.list({ sort: "best", only: [], from: rank - 1, count: 1 }).rows;
    return row ? [{ url: house.url, rank, houseId: row.houseId }] : [];
  });
}

export function registerAgentHomesRoute(app: FastifyInstance, deps: AgentHomesDeps): void {
  const { pool, config } = deps;
  const sessions = createDirectSessions(deps.getRuntime);
  const path = "/v1/agent/session/:id/homes";

  const opened = async (request: FastifyRequest) => {
    const homes = homesOf(await deps.getRuntime());
    const { session, runtime } = await sessions.sessionFor(request);
    return { session, runtime, open: () => homes.open(session) };
  };

  app.post(`${path}/evidence`, async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const homes = homesOf(await deps.getRuntime());
    const body = parseOrThrow(EvidenceBodySchema, request.body);
    const answer = answerFrom(body);
    return sessions.mutate(id, request.log, async (session) => {
      const { ranking } = await homes.open(session);
      const space = body.kind === "word" ? await currentStyleSpace(pool) : null;
      try {
        const result = session.engine.observe(evidenceFromAnswer(answer, ranking, space, "tap"));
        if (!result.ok) throw new ApiError(400, "INVALID_EVIDENCE", result.error.message);
      } catch (err) {
        throw asApiError(err);
      }
      return {};
    });
  });

  app.get(`${path}/list`, async (request): Promise<HomesPage> => {
    const { sort, only, from } = parseOrThrow(ListQuerySchema, request.query);
    const { open } = await opened(request);
    const homes = await open();
    return homes.list({ sort, only: only.map(homeFilter), from, count: HOMES_PER_PAGE });
  });

  app.get(`${path}/doors`, async (request): Promise<DoorsView> => {
    const { session, runtime } = await opened(request);
    const { profile } = session.engine.snapshot();
    const { brief } = await briefWithWards(pool, profile, likedWards(session, runtime));
    return doorsFor(pool, session.id, brief);
  });

  app.post(`${path}/rerank`, async (request): Promise<{ view: AgentStateView }> => {
    const { session, runtime } = await opened(request);
    return { view: await viewOf(session, runtime, request.log) };
  });

  app.post(`${path}/added`, async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const homes = homesOf(await deps.getRuntime());
    const body = parseOrThrow(AddedBodySchema, request.body);
    const isAllowed = body.via === "extension" ? config.EXTENSION_ENABLED : config.PASTE_ENABLED;
    if (!isAllowed) {
      throw new ApiError(403, "HOMES_DOOR_DISABLED", "Adding homes this way is turned off.");
    }
    return sessions.mutate(id, request.log, async (session) => {
      const { added, leftOut } = await addHomes(pool, session.id, body);
      session.engine.setMode("homes");
      const { ranking } = await homes.open(session);
      return { leftOut, ranks: await ranksOf(pool, session, ranking, added, body) };
    });
  });

  app.get(`${path}/:houseId`, async (request): Promise<HomeDetail> => {
    const { houseId } = parseOrThrow(HouseParamsSchema, request.params);
    const { open } = await opened(request);
    const detail = await (await open()).detail(houseId);
    if (!detail) throw homeNotFound();
    return detail;
  });
}
