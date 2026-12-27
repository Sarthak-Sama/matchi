import { FactKeySchema, RejectReasonSchema } from "@tokyo/shared";
import type {
  Engine,
  Evidence,
  HomeChange,
  HomeFilter,
  HomeNearMiss,
  HomeSession,
  HomesView,
  LoggedEvidence,
  ObserveResult,
} from "@tokyo/shared";
import { z } from "zod";

import { rowsOf } from "../db.js";
import type { DbPool } from "../db.js";
import type { OpenHomes } from "../homes/service.js";
import { placeNames, unusedPlaces } from "./home-wants.js";
import { relax } from "./tool-engine.js";
import {
  formatHome,
  formatHomeDetail,
  formatHomeRelax,
  formatHomeRow,
  formatHomeWhyNot,
  formatInquiry,
  formatNearMiss,
  formatSearch,
  namesOf,
} from "./tool-format-homes.js";
import type { HomeContext } from "./tool-format-homes.js";
import { toPercent } from "./tool-format.js";
import { ToolFailure, ok } from "./tool-types.js";
import type { ToolContext, ToolDef } from "./tool-types.js";

const MAX_LISTED = 10;
const MAX_COMPARED = 5;

const HomeIdSchema = z.string().min(1).max(100);

const unknownHome = (id: string): ToolFailure =>
  new ToolFailure(
    "unknown_home",
    `This conversation has no home "${id}". Use a home_id you were given.`,
  );

export const isUnknownHome = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "code" in err && err.code === "unknown_home";

// Whatever goes wrong with stored homes, the rest of the conversation goes on.
async function open(ctx: ToolContext): Promise<OpenHomes> {
  try {
    if (ctx.homes) return await ctx.homes.open(ctx.session);
  } catch (err) {
    ctx.onError?.(err);
  }
  throw new ToolFailure(
    "homes_unavailable",
    "Home search isn't working right now. Say so plainly, and that asking about areas still works.",
  );
}

const profileOf = (ctx: ToolContext) => ctx.session.engine.snapshot().profile;

const PICKS = 3;

// Homes that fit but can't be picks yet are still worth naming when there are few picks.
async function alsoFit(ctx: ToolContext, homes: OpenHomes, view: HomesView) {
  const { shortlist, total } = view.recommendation;
  if (shortlist.length >= PICKS || total <= shortlist.length) return {};
  const page = await homes.list({ sort: "best", only: [], from: 0, count: PICKS });
  const isPick = new Set(shortlist.map((row) => row.houseId));
  const rows = page.rows.filter((row) => !isPick.has(row.houseId));
  if (rows.length === 0) return {};
  const { context } = await contextFor(
    ctx,
    homes,
    rows.map((row) => row.houseId),
  );
  return {
    also_fit: rows.map((row) => formatHomeRow(row, page.cards[row.houseId]!, context)),
    also_fit_label: "these fit too; name them, and say what each one's caution says",
  };
}

// An offer they have heard once is not made again in words. The page still shows it.
export function notYetSaid(
  view: Pick<HomesView, "nearMisses" | "recommendation" | "cards">,
  turns: ToolContext["session"]["turns"],
): HomeNearMiss[] {
  const { nearMisses = [], recommendation, cards } = view;
  if (recommendation.total === 0) return nearMisses;
  const names = namesOf(cards);
  const replies = turns.filter((turn) => turn.role === "assistant").map((turn) => turn.content);
  return nearMisses.filter(({ kind, changes, best }) => {
    const { name_en, name_ja } = names.get(best.houseId)!;
    const marks = kind === "flats_each" ? [] : changes.map(newLimitText);
    const said = [name_en, name_ja, ...marks].filter((mark): mark is string => Boolean(mark));
    return !replies.some((reply) => said.some((mark) => reply.includes(mark)));
  });
}

const newLimitText = ({ limit, newValue }: HomeChange): string | null =>
  newValue !== null && (limit === "budget" || limit === "move_in_budget")
    ? `¥${newValue.toLocaleString("en-US")}`
    : null;

const SearchHomesInputSchema = z.object({}).strict();

export const searchHomes: ToolDef<typeof SearchHomesInputSchema> = {
  name: "search_homes",
  description:
    "Rank every stored home for this person: the picks with everything a reply needs about them (costs, commute, wishes, what to ask), " +
    "how many homes fit, what was left out and why, and the next question. The only source of home rankings. " +
    "It runs by itself after a change to the profile or an answer.",
  schema: SearchHomesInputSchema,
  async run(_input, ctx) {
    ctx.session.engine.setMode("homes");
    const homes = await open(ctx);
    const view = await homes.view();
    const profile = profileOf(ctx);
    const nearMisses = notYetSaid(view, ctx.session.turns);
    const [unused, places] = await Promise.all([unusedPlaces(ctx, profile), placeNames(ctx)]);
    const search = formatSearch(view, profile, {
      ...unused,
      nearMisses,
      places,
      evidence: ctx.session.engine.snapshot().evidence as LoggedEvidence[],
    });
    return ok({ ...search, ...(await alsoFit(ctx, homes, view)) });
  },
};

const FilterSchema = z.union([FactKeySchema, z.literal("confirmed_today")]);
export const homeFilter = (only: z.output<typeof FilterSchema>): HomeFilter =>
  only === "confirmed_today" ? { confirmedToday: true } : { fact: only };
export const HomeSortSchema = z.enum(["best", "monthly", "move_in", "commute", "size", "newest"]);

const ListHomesInputSchema = z
  .object({
    sort: HomeSortSchema.default("best"),
    only: z.array(FilterSchema).max(10).default([]),
    from: z.number().int().nonnegative().default(0),
    count: z.number().int().min(1).max(MAX_LISTED).default(5),
  })
  .strict();

async function contextFor(ctx: ToolContext, homes: OpenHomes, ids: readonly string[]) {
  const cards = await homes.cards(ids);
  const { learning } = homes.ranking.recommend().taste;
  const context: HomeContext = {
    profile: profileOf(ctx),
    names: namesOf(cards),
    places: await placeNames(ctx),
    learning,
  };
  return { cards, context };
}

export const listHomes: ToolDef<typeof ListHomesInputSchema> = {
  name: "list_homes",
  description:
    "Only when they ask for more homes, or for a list: homes beyond the picks, sorted (best, monthly, move_in, commute, size, newest) and filtered by facts " +
    "their adverts state, or confirmed_today. from skips that many; the picks come first when sorted by best.",
  schema: ListHomesInputSchema,
  async run({ sort, only, from, count }, ctx) {
    const homes = await open(ctx);
    const page = await homes.list({ sort, only: only.map(homeFilter), from, count });
    const { context } = await contextFor(
      ctx,
      homes,
      page.rows.map((row) => row.houseId),
    );
    return ok({
      sorted_by: sort,
      matching_count: page.total,
      homes: page.rows.map((row) => formatHomeRow(row, page.cards[row.houseId]!, context)),
      next_from: page.next === null ? null : from + page.rows.length,
    });
  },
};

const GetHomeInputSchema = z.object({ home_id: HomeIdSchema }).strict();

export const getHome: ToolDef<typeof GetHomeInputSchema> = {
  name: "get_home",
  description:
    "Only when they ask about one home in depth: everything known about it: every fee as an amount, none or not stated, commute, stated facts, what the " +
    "photos show, who confirmed it and what to ask.",
  schema: GetHomeInputSchema,
  async run({ home_id }, ctx) {
    const homes = await open(ctx);
    const detail = await homes.detail(home_id);
    if (!detail) throw unknownHome(home_id);
    const { context } = await contextFor(ctx, homes, [home_id]);
    return ok(formatHomeDetail(detail, context));
  },
};

export const draftInquiry: ToolDef<typeof GetHomeInputSchema> = {
  name: "draft_inquiry",
  description:
    "When they want to contact whoever rents a home out, ask about it or view it: the message is written for them from stored facts, " +
    "with a checklist for the viewing. Returns what it asks and where they find it. Nothing is sent.",
  schema: GetHomeInputSchema,
  async run({ home_id }, ctx) {
    const homes = await open(ctx);
    const detail = await homes.detail(home_id);
    if (!detail) throw unknownHome(home_id);
    const { context } = await contextFor(ctx, homes, [home_id]);
    return ok(formatInquiry(detail, context));
  },
};

const CompareHomesInputSchema = z.object({ a: HomeIdSchema, b: HomeIdSchema }).strict();

function rowOf(ranking: HomeSession, houseId: string) {
  const standing = ranking.whyNot(houseId);
  if (!("rank" in standing)) return null;
  return (
    ranking.list({ sort: "best", only: [], from: standing.rank - 1, count: 1 }).rows[0] ?? null
  );
}

export const compareHomes: ToolDef<typeof CompareHomesInputSchema> = {
  name: "compare_homes",
  description: "Two homes side by side, and the chance the first suits this person better.",
  schema: CompareHomesInputSchema,
  async run({ a, b }, ctx) {
    if (a === b) throw new ToolFailure("invalid_input", "Compare needs two different homes.");
    const homes = await open(ctx);
    const { cards, context } = await contextFor(ctx, homes, [a, b]);
    const sides = [a, b].map((id) => {
      const card = cards[id];
      if (!card) throw unknownHome(id);
      const row = rowOf(homes.ranking, id);
      if (row) return formatHome({ ...row, houseId: id }, card, context);
      return formatHomeWhyNot(homes.ranking.whyNot(id), context.names);
    });
    const isBothRanked = [a, b].every((id) => rowOf(homes.ranking, id) !== null);
    return ok({
      homes: sides,
      ...(isBothRanked && {
        first_beats_second_percent: toPercent(homes.ranking.compare(a, b).pABeatsB),
      }),
    });
  },
};

export const whyNotHome: ToolDef<typeof GetHomeInputSchema> = {
  name: "why_not_home",
  description: "Why one home is not among the picks, or was left out.",
  schema: GetHomeInputSchema,
  async run({ home_id }, ctx) {
    const homes = await open(ctx);
    const why = homes.ranking.whyNot(home_id);
    if (why.kind === "unknown_home") throw unknownHome(home_id);
    const { context } = await contextFor(ctx, homes, [home_id]);
    return ok(formatHomeWhyNot(why, context.names));
  },
};

// Answers about homes

const JudgedSchema = {
  home_id: HomeIdSchema,
  over: z.array(HomeIdSchema).min(1).max(MAX_COMPARED).optional(),
};
export const HomeAnswerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choose"), ...JudgedSchema }).strict(),
  z
    .object({ kind: z.literal("reject"), ...JudgedSchema, reason: RejectReasonSchema.optional() })
    .strict(),
  z
    .object({
      kind: z.literal("style_word"),
      word: z.string().trim().min(1).max(60),
      sign: z.union([z.literal(1), z.literal(-1)]),
    })
    .strict(),
]);
export type HomeAnswer = z.output<typeof HomeAnswerSchema>;

interface StyleSpace {
  id: string;
  words: string[];
}

export async function currentStyleSpace(pool: DbPool): Promise<StyleSpace | null> {
  const [space] = await rowsOf<StyleSpace>(
    pool,
    `SELECT space_id AS id, ARRAY(SELECT jsonb_object_keys(words)) AS words
     FROM public.taste_spaces WHERE active`,
  );
  return space ?? null;
}

export const likedHomes = (engine: Engine): Set<string> =>
  new Set(
    engine
      .snapshot()
      .evidence.flatMap((item) => (item.type === "choose_home" ? [item.chosen.house] : [])),
  );

// Evidence about homes carries their numbers. They come from here, never from a model or a browser.
export function evidenceFromAnswer(
  answer: HomeAnswer,
  ranking: HomeSession,
  space: StyleSpace | null,
  source: "text" | "tap",
  // Homes they would ask about too. Liking one more says nothing against those.
  liked: ReadonlySet<string> = new Set(),
): Evidence {
  const base = { source, strength: "normal" as const };
  if (answer.kind === "style_word") {
    const word = answer.word.toLowerCase();
    const quote = answer.sign === 1 ? word : `not ${word}`;
    return {
      ...base,
      type: "style_word",
      word,
      sign: answer.sign,
      quote,
      space: space?.id ?? "none",
    };
  }
  const picks = ranking.recommend().shortlist.map((home) => home.houseId);
  const isFree = (id: string): boolean =>
    id !== answer.home_id && (answer.kind !== "choose" || !liked.has(id));
  const others = answer.over?.filter((id) => id !== answer.home_id) ?? picks.filter(isFree);
  if (others.length === 0) {
    const [next] = ranking
      .list({ sort: "best", only: [], from: 0, count: liked.size + 2 })
      .rows.filter((row) => isFree(row.houseId));
    if (next) others.push(next.houseId);
  }
  if (others.length === 0) {
    throw new ToolFailure("invalid_input", "There is no other home to compare it with.");
  }
  const home = ranking.vector(answer.home_id);
  const set = others.slice(0, MAX_COMPARED).map((id) => ranking.vector(id));
  if (answer.kind === "choose") {
    const at = new Date().toISOString();
    return { ...base, type: "choose_home", chosen: home, over: set, at };
  }
  return {
    ...base,
    type: "reject_home",
    home,
    set,
    ...(answer.reason === undefined ? {} : { reason: answer.reason }),
  };
}

// False when they had not said it.
export function takeBackWord(engine: Engine, word: string): boolean {
  const said = engine
    .snapshot()
    .evidence.filter((item) => item.type === "style_word" && item.word === word.toLowerCase());
  for (const { id } of said) engine.removeEvidence(id!);
  return said.length > 0;
}

// What they said of the same word before is replaced: a new item may get the id of one long
// removed, and items count in the order of their ids.
export function sayHome(engine: Engine, item: Evidence): ObserveResult {
  if (item.type === "style_word") takeBackWord(engine, item.word);
  return engine.observe(item);
}

const ObserveHomeInputSchema = z
  .object({ items: z.array(HomeAnswerSchema).min(1).max(10) })
  .strict();

export const observeHome: ToolDef<typeof ObserveHomeInputSchema> = {
  name: "observe_home",
  description:
    "Record what the person thinks of a home, by home_id, or a word for the look they want. choose: they like it " +
    "or would ask about it (over: the homes it beat, the current picks unless given). reject: not for them, with " +
    "the reason if they gave one. style_word: modern, bright, cosy and so on, sign 1 for wanted, -1 for unwanted.",
  schema: ObserveHomeInputSchema,
  async run({ items }, ctx) {
    const { engine } = ctx.session;
    const homes = await open(ctx);
    const hasWords = items.some((item) => item.kind === "style_word");
    const space = hasWords ? await currentStyleSpace(ctx.pool) : null;
    // Read every home before the first answer changes the ranking.
    const liked = likedHomes(engine);
    for (const item of items) if (item.kind === "choose") liked.add(item.home_id);
    const evidence = items.map((item) =>
      evidenceFromAnswer(item, homes.ranking, space, "text", liked),
    );
    const results = evidence.map((item) => {
      const result = sayHome(engine, item);
      if (!result.ok) return { stored: false, type: item.type, error: result.error };
      const isUnread = item.type === "style_word" && !space?.words.includes(item.word);
      return {
        stored: true,
        id: result.id,
        type: item.type,
        surprising: result.surprising,
        ...(isUnread && {
          unread_word: { untrusted_text: item.word },
          effect:
            "Kept, but homes can't be sorted by this word yet; the page tells the person. If they mean the same " +
            "as, or the opposite of, a word that can be sorted by, record that one too.",
          words_it_can_sort_by: space?.words ?? [],
        }),
      };
    });
    return ok({ items: results });
  },
};

// The same question about homes or areas, whichever the conversation is about.
export const relaxEither: ToolDef<typeof relax.schema> = {
  ...relax,
  description:
    "What changing one firm limit or must would open, or two together when no single one does: homes when the conversation is about homes, else areas.",
  async run(input, ctx) {
    if (ctx.session.engine.snapshot().mode !== "homes") return relax.run(input, ctx);
    const homes = await open(ctx);
    const options = homes.ranking.relax();
    const flats = homes.ranking.nearMisses().filter(({ kind }) => kind === "flats_each");
    const best = options.flatMap((option) => option.bestHouseId ?? []);
    const inFlats = flats.map((miss) => miss.best.houseId);
    const { cards, context } = await contextFor(ctx, homes, [...best, ...inFlats]);
    return ok({
      options: formatHomeRelax(options, context.profile, context.names),
      ...(options.length === 0 && { answer: "no single change, and no two, open another home" }),
      ...(flats.length > 0 && {
        or_a_flat_each: flats
          .filter((miss) => cards[miss.best.houseId])
          .map((miss) => formatNearMiss(miss, cards, context)),
      }),
    });
  },
};

export const HOME_TOOLS: ToolDef<z.ZodType>[] = [
  searchHomes,
  listHomes,
  getHome,
  compareHomes,
  whyNotHome,
  observeHome,
  draftInquiry,
];
