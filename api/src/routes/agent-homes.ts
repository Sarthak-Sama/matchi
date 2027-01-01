import { FactKeySchema, RejectReasonSchema, SCREEN_CROPS } from "@tokyo/shared";
import type {
  AgentStateView,
  DoorsView,
  Evidence,
  HomeDetail,
  HomeSession,
  HomesUpdates,
  LookView,
  ScreenshotReading,
  StylePicture,
} from "@tokyo/shared";
import { inTransaction } from "@tokyo/shared/server";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { AgentSession } from "../agent/session.js";
import { viewerOf } from "../agent/session-guard.js";
import {
  HomeSortSchema,
  currentStyleSpace,
  evidenceFromAnswer,
  homeFilter,
  likedHomes,
  isUnknownHome,
  sayHome,
  takeBackWord,
} from "../agent/tool-homes.js";
import type { HomeAnswer } from "../agent/tool-homes.js";
import { ToolFailure } from "../agent/tool-types.js";
import { recordUse } from "../agent/usage.js";
import type { Config } from "../config.js";
import { homeDb, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { briefWithWards, doorsFor } from "../homes/doors.js";
import { homesFor, withinLimit } from "../homes/entitlements.js";
import { look } from "../homes/look.js";
import { addHomes, keepScreenReading, listMemberHomes } from "../homes/member-homes.js";
import {
  CROP_LIMITS,
  lookAtScreen,
  pictureFrom,
  readScreenshot,
  SCREENSHOT_LIMITS,
  type Picture,
  type PictureLimits,
} from "../homes/read-listing.js";
import { GONE_REPORTS_A_DAY, reportHome } from "../homes/report.js";
import type { HomesPage, OpenHomes } from "../homes/service.js";
import { homeUpdates } from "../homes/updates.js";
import { IdParamsSchema, createDirectSessions, viewOf } from "./lib/direct-session.js";
import { parseOrThrow } from "./lib/validation.js";

export interface AgentHomesDeps {
  getRuntime: () => Promise<AgentRuntime>;
  pool: DbPool;
  config: Pick<
    Config,
    "EXTENSION_ENABLED" | "PASTE_ENABLED" | "LIVE_LOOK_ENABLED" | "WORKER_URL" | "WORKER_SECRET"
  >;
}

const HOMES_PER_PAGE = 20;

const HouseIdSchema = z.string().min(1).max(100);
const HouseParamsSchema = z.object({ id: z.string().min(1), houseId: HouseIdSchema });
const JudgedSchema = {
  houseId: HouseIdSchema,
  over: z.array(HouseIdSchema).min(1).max(5).optional(),
};
// "photo:<photo id>", "home:<house id>" or "ref:<reference photo id>", as the page was given them.
const PictureIdSchema = z.string().regex(/^(?:photo|home|ref):[\w:-]{1,100}$/);
const StyleBodySchema = z
  .object({
    kind: z.literal("style"),
    chosen: z.array(PictureIdSchema).min(1).max(4),
    // Every other picture that was on the page.
    over: z.array(PictureIdSchema).min(1).max(12),
  })
  .strict()
  .refine(
    ({ chosen, over }) => new Set([...chosen, ...over]).size === chosen.length + over.length,
    {
      message: "Each picture may be named once",
    },
  );
// Ids only: the numbers behind a home or a picture always come from the server.
const EvidenceBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choose"), ...JudgedSchema }).strict(),
  z
    .object({ kind: z.literal("reject"), ...JudgedSchema, reason: RejectReasonSchema.optional() })
    .strict(),
  z
    .object({
      kind: z.literal("word"),
      word: z.string().trim().min(1).max(60),
      // 0 takes back what they said of it.
      sign: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
    })
    .strict(),
  StyleBodySchema,
]);
type EvidenceBody = z.output<typeof EvidenceBodySchema>;

const wordNotSaid = (): ApiError =>
  new ApiError(
    404,
    "WORD_NOT_SAID",
    "You haven’t told me that word, so there is nothing to remove.",
  );

async function pickFrom(
  { ranking, styleRefs }: OpenHomes,
  { chosen, over }: z.output<typeof StyleBodySchema>,
): Promise<Evidence> {
  const { space, refs } = await styleRefs([...chosen, ...over]);
  const question = ranking.recommend().nextQuestion;
  const asked =
    question?.kind === "style_pair" ? [question.a, question.b].map((one) => one.houseId) : [];
  const shown = [...chosen, ...over];
  const isAsked =
    asked.length === shown.length && asked.every((id) => shown.includes(`home:${String(id)}`));
  return {
    type: "pick_style",
    strength: "normal",
    source: "tap",
    quote: chosen.length === 1 ? "the photo I picked" : "the photos I picked",
    ...(isAsked && { answersQuestion: true }),
    space,
    chosen: refs.slice(0, chosen.length),
    rejected: refs.slice(chosen.length),
  };
}

function answerFrom(body: Exclude<EvidenceBody, { kind: "style" }>): HomeAnswer | null {
  if (body.kind === "word") {
    return body.sign === 0 ? null : { kind: "style_word", word: body.word, sign: body.sign };
  }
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
  kind: z.enum(["houses", "share_houses"]).optional(),
});
const LookBodySchema = z.object({ more: z.boolean().default(false) }).strict();
const MAX_SHOWN = 100;
// "<house>~<room>,…", the page's first list in order and then any other home on it.
const ShownSchema = z
  .string()
  .max(10_000)
  .regex(/^(?:[\w:-]+~[\w:-]+(?:,|$))*$/)
  .transform((text) =>
    text
      .split(",")
      .filter((pair) => pair !== "")
      .slice(0, MAX_SHOWN)
      .map((pair) => {
        const [houseId, roomId] = pair.split("~") as [string, string];
        return { houseId, roomId };
      }),
  );
const UpdatesQuerySchema = z.object({
  cursor: z.string().regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z(?:\|\d{1,3})?$/),
  since: z.iso.datetime(),
  shown: ShownSchema.default([]),
  total: z.coerce.number().int().nonnegative(),
});
const ReportBodySchema = z
  .object({ what: z.enum(["there", "gone", "price"]), roomId: HouseIdSchema })
  .strict();
const AddedBodySchema = z.looseObject({
  via: z.string(),
  sourceUrl: z.string().nullable(),
  rooms: z.array(z.unknown()),
});
const LinkedRoomSchema = z.object({ url: z.string() });
const ScreenshotBodySchema = z.object({ image: z.string() }).strict();
const PhotosBodySchema = z
  .object({
    homeId: z.string().max(100),
    crops: z.array(z.string()).min(1).max(SCREEN_CROPS.perHome),
  })
  .strict();
// A screenshot as base64, with room for the words around it.
const SCREENSHOT_BODY_BYTES = Math.ceil(SCREENSHOT_LIMITS.bytes / 3) * 4 + 1000;

const tooManyPictures = (): ApiError =>
  new ApiError(429, "RATE_LIMITED", "That's a lot of pictures. Try again later.");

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

function picturesFrom(sent: readonly string[], limits: PictureLimits): Picture[] {
  return sent.map((base64) => {
    const picture = pictureFrom(base64, limits);
    if (picture) return picture;
    throw new ApiError(
      400,
      "UNREADABLE_PICTURE",
      "That isn't a picture I can read, or it's too big.",
    );
  });
}

// Each added home's id, so photos seen on its page later can be tied to it.
async function idsOf(
  pool: DbPool,
  sessionId: string,
  added: readonly string[],
): Promise<{ url: string; id: string }[]> {
  const mine = new Set(added);
  const homes = await listMemberHomes(pool, sessionId);
  return homes.flatMap(({ id, house }) => (mine.has(id) ? [{ url: house.url, id }] : []));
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
    const homes = await homesFor(deps.getRuntime, request);
    const { session, runtime } = await sessions.sessionFor(request);
    return { session, runtime, open: () => homes.open(session) };
  };

  app.post(`${path}/evidence`, async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const homes = await homesFor(deps.getRuntime, request);
    const body = parseOrThrow(EvidenceBodySchema, request.body);
    const evidenceFor = async (
      open: OpenHomes,
      liked: ReadonlySet<string>,
    ): Promise<Evidence | null> => {
      if (body.kind === "style") return pickFrom(open, body);
      const answer = answerFrom(body);
      const space = body.kind === "word" ? await currentStyleSpace(pool) : null;
      return answer && evidenceFromAnswer(answer, open.ranking, space, "tap", liked);
    };
    const keep = () =>
      sessions.mutate(request, id, async (session) => {
        const { engine } = session;
        const open = await homes.open(session);
        try {
          const item = await evidenceFor(open, likedHomes(engine));
          if (item === null) {
            if (body.kind === "word" && takeBackWord(engine, body.word)) return {};
            throw wordNotSaid();
          }
          const result = sayHome(engine, item);
          if (!result.ok) throw new ApiError(400, "INVALID_EVIDENCE", result.error.message);
        } catch (err) {
          throw asApiError(err);
        }
        return {};
      });
    // Turning a home down or naming a look is never limited.
    const isLimited = body.kind === "choose" || body.kind === "style";
    return isLimited ? withinLimit(request, pool, "taste", keep) : keep();
  });

  app.get(`${path}/style`, async (request): Promise<{ pictures: StylePicture[] }> => {
    const { open } = await opened(request);
    return { pictures: await (await open()).styleGrid() };
  });

  app.get(`${path}/list`, async (request): Promise<HomesPage> => {
    const { sort, only, from, kind } = parseOrThrow(ListQuerySchema, request.query);
    const { open } = await opened(request);
    const homes = await open();
    const filters = only.map(homeFilter);
    if (kind) filters.push({ share: kind === "share_houses" });
    return homes.list({ sort, only: filters, from, count: HOMES_PER_PAGE });
  });

  app.get(`${path}/doors`, async (request): Promise<DoorsView> => {
    const { session, runtime } = await opened(request);
    const { profile } = session.engine.snapshot();
    const { brief } = await briefWithWards(pool, profile, likedWards(session, runtime));
    return doorsFor(pool, session.id, brief);
  });

  app.post(`${path}/look`, async (request): Promise<LookView> => {
    const { more } = parseOrThrow(LookBodySchema, request.body ?? {});
    const { session, runtime, open } = await opened(request);
    if (!config.LIVE_LOOK_ENABLED) return { state: "off", sites: [], pending: 0 };
    const { profile } = session.engine.snapshot();
    const run = async (): Promise<LookView> => {
      const [{ brief }, { ranking }, brought] = await Promise.all([
        briefWithWards(pool, profile, likedWards(session, runtime)),
        open(),
        listMemberHomes(pool, session.id),
      ]);
      return look(pool, { brief, ranking, brought, readMore: more });
    };
    // An open page asks every few seconds by itself; only a person asks for more.
    if (!more) return run();
    return withinLimit(request, pool, "check", run, ({ state }) => state !== "off");
  });

  app.get(`${path}/updates`, async (request, reply): Promise<HomesUpdates | undefined> => {
    const asked = parseOrThrow(UpdatesQuerySchema, request.query);
    const { open } = await opened(request);
    const updates = await homeUpdates(pool, open, asked);
    return updates ?? reply.status(204).send();
  });

  // One report hides a home from everyone until its page is read again, so an address has only a few.
  const reportLimit = app.createRateLimit({
    max: GONE_REPORTS_A_DAY,
    timeWindow: "1 day",
    keyGenerator: (request) => `gone:${request.ip}`,
  });
  app.post(`${path}/:houseId/report`, async (request): Promise<{ view: AgentStateView }> => {
    const { houseId } = parseOrThrow(HouseParamsSchema, request.params);
    const { what, roomId } = parseOrThrow(ReportBodySchema, request.body);
    const { session, runtime, open } = await opened(request);
    const [card] = await (await open()).shown([{ houseId, roomId }]);
    if (!card || card.sample) throw homeNotFound();
    if (what === "gone") {
      const used = await reportLimit(request);
      if (!used.isAllowed && used.isExceeded) {
        throw new ApiError(429, "RATE_LIMITED", "That's a lot of reports for one day. Thank you.");
      }
    }
    await reportHome(pool, session.id, { houseId, roomId: card.roomId, what });
    return { view: await viewOf(session, runtime, request.log) };
  });

  app.post(`${path}/rerank`, async (request): Promise<{ view: AgentStateView }> => {
    const { session, runtime } = await opened(request);
    return { view: await viewOf(session, runtime, request.log) };
  });

  app.post(`${path}/added`, async (request) => {
    const { id } = parseOrThrow(IdParamsSchema, request.params);
    const homes = await homesFor(deps.getRuntime, request);
    const body = parseOrThrow(AddedBodySchema, request.body);
    const isAllowed = body.via === "extension" ? config.EXTENSION_ENABLED : config.PASTE_ENABLED;
    if (!isAllowed) {
      throw new ApiError(403, "HOMES_DOOR_DISABLED", "Adding homes this way is turned off.");
    }
    return sessions.mutate(request, id, async (session) => {
      const { added, leftOut } = await inTransaction(homeDb(pool), (tx) =>
        addHomes(tx, session.id, body),
      );
      session.engine.setMode("homes");
      const { ranking } = await homes.open(session);
      const ranks = await ranksOf(pool, session, ranking, added, body);
      return { leftOut, ranks, homes: await idsOf(pool, session.id, added) };
    });
  });

  // Uploads cost more than other calls, so each conversation gets its own limit on top of the one
  // for its address.
  const limitFor = (max: number, timeWindow: string) => {
    const check = app.createRateLimit({
      max,
      timeWindow,
      keyGenerator: (request) => (request.params as { id: string }).id,
    });
    return async (request: FastifyRequest): Promise<void> => {
      const used = await check(request);
      if (!used.isAllowed && used.isExceeded) {
        throw tooManyPictures();
      }
    };
  };
  const screenshotLimit = limitFor(10, "1 hour");
  // Opening more conversations gives nobody more of the day's budget for reading pictures.
  const screenshotsFrom = app.createRateLimit({
    max: 30,
    timeWindow: "1 day",
    keyGenerator: (request) => `screenshot:${request.ip}`,
  });
  const photosLimit = limitFor(40, "1 minute");

  app.post(
    `${path}/added/read`,
    { bodyLimit: SCREENSHOT_BODY_BYTES },
    async (request): Promise<ScreenshotReading> => {
      await opened(request);
      if (!config.PASTE_ENABLED) {
        throw new ApiError(403, "HOMES_DOOR_DISABLED", "Adding homes this way is turned off.");
      }
      await screenshotLimit(request);
      const used = await screenshotsFrom(request);
      if (!used.isAllowed && used.isExceeded) throw tooManyPictures();
      const { image } = parseOrThrow(ScreenshotBodySchema, request.body);
      const [picture] = picturesFrom([image], SCREENSHOT_LIMITS);
      const accountId = await viewerOf(request);
      return readScreenshot(picture!, {
        db: homeDb(pool),
        onUse: (use) =>
          recordUse(pool, accountId, { kind: "read_screenshot", units: 1, ...use }).catch(
            (err: unknown) => request.log.warn({ err }, "usage ledger write failed"),
          ),
      });
    },
  );

  app.post(`${path}/added/photos`, async (request) => {
    const { session, runtime } = await opened(request);
    if (!config.EXTENSION_ENABLED) {
      throw new ApiError(403, "HOMES_DOOR_DISABLED", "Adding homes this way is turned off.");
    }
    await photosLimit(request);
    const { homeId, crops } = parseOrThrow(PhotosBodySchema, request.body);
    const pictures = picturesFrom(crops, CROP_LIMITS);
    const home = (await listMemberHomes(pool, session.id)).find((one) => one.id === homeId);
    if (!home) throw homeNotFound();
    const reading = await lookAtScreen(
      config,
      { shareHouse: home.house.homeType === "share_house", yearBuilt: home.house.yearBuilt },
      pictures,
    );
    if (!reading) return { state: "unavailable" as const };
    await keepScreenReading(pool, session.id, homeId, reading);
    const view = await viewOf(session, runtime, request.log);
    return { state: "looked" as const, inside: reading.stylePhotos, view };
  });

  app.get(`${path}/:houseId`, async (request): Promise<HomeDetail> => {
    const { houseId } = parseOrThrow(HouseParamsSchema, request.params);
    const { open } = await opened(request);
    const detail = await (await open()).detail(houseId);
    if (!detail) throw homeNotFound();
    return detail;
  });
}
