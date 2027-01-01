import { FACTS } from "@tokyo/shared";
import type { Evidence, RejectReason, WeightKey, Wish } from "@tokyo/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { createMemories, readItem, traitsOf } from "../agent/memories.js";
import type { Memories, MemoryItem, Trait } from "../agent/memories.js";
import { requireAccount } from "../auth/current-account.js";
import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import { ApiError } from "../errors.js";
import { parseOrThrow } from "./lib/validation.js";

const UNREADABLE = "Something saved earlier that Matchi can no longer read";

const WEIGHTS: Record<WeightKey, string> = {
  supermarkets: "supermarkets",
  dining: "places to eat",
  konbini: "convenience stores",
  cuisine_variety: "variety of food",
  late_night: "places open late",
  health: "health care",
  green_space: "green space",
  residential_calm: "a calm neighbourhood",
  road_rail_exposure: "road and rail noise",
  bars: "bars",
  dining_reach: "places to eat within reach",
  connectedness: "good train connections",
  safety: "safety",
  station_walk: "the walk to the station",
  taste: "how a home looks",
  condition: "the condition of a home",
  room_size: "room size",
  own_facilities: "your own bathroom and kitchen",
  shared_space: "shared spaces",
  wishes: "your wishes",
  saving: "saving money",
};

const REASONS: Record<RejectReason, string> = {
  cost: "too expensive",
  looks: "the look",
  too_far: "too far",
  too_small: "too small",
  condition: "its condition",
  shared: "shared facilities",
  area: "the area",
};

const WISHES: Record<Wish["strength"], string> = {
  must: "Must have",
  want: "Would like",
  want_a_lot: "Would very much like",
  avoid: "Would rather not have",
};

const yen = (amount: number): string => `¥${amount.toLocaleString("en-US")}`;

function wishWords({ fact, strength, min, max }: Wish): string {
  const label = FACTS[fact].label;
  const limits = [
    ...(min === undefined ? [] : [`at least ${String(min)}`]),
    ...(max === undefined ? [] : [`at most ${String(max)}`]),
  ];
  return [`${WISHES[strength]}: ${label.toLowerCase()}`, ...limits].join(", ");
}

function traitWords(trait: Trait): string {
  switch (trait.name) {
    case "budget":
      return trait.limit.firm
        ? `Rent of at most ${yen(trait.limit.value)} a month`
        : `Rent of about ${yen(trait.limit.value)} a month`;
    case "maxDeposit":
    case "maxKeyMoney": {
      const fee = trait.name === "maxDeposit" ? "deposit" : "key money";
      const { value, firm } = trait.limit;
      if (value === 0) return firm ? `No ${fee}` : `Rather no ${fee}`;
      return `${firm ? "At most" : "About"} ${yen(value)} of ${fee}`;
    }
    case "asCheapAsPossible":
      return "As cheap as possible";
    case "wish":
      return wishWords(trait.wish);
    case "openWish":
      return `You asked for “${trait.text}”`;
  }
}

function evidenceWords(e: Evidence, area: (id: string) => string): string {
  const areas = (ids: readonly string[]): string => ids.map(area).join(", ");
  switch (e.type) {
    case "prefer_area":
      return `Prefers ${area(e.a)} to ${area(e.b)}`;
    case "pick_from_set":
      return `Chose ${area(e.chosen)} out of ${areas(e.set)}`;
    case "reject_area":
      return `Turned down ${area(e.rejected)}`;
    case "rank_areas":
      return `Ranked these areas: ${areas(e.ranked)}`;
    case "like_area":
      return `Likes ${area(e.area)}`;
    case "dislike_area":
      return `Doesn't like ${area(e.area)}`;
    case "viewed_area":
      return `Looked at ${area(e.area)}`;
    case "direction":
      return `Wants ${e.sign === 1 ? "more" : "less"} of this: ${WEIGHTS[e.feature]}`;
    case "magnitude":
      return `How much ${WEIGHTS[e.feature]} matters: ${e.tier}`;
    case "compare_importance":
      return `Cares more about ${WEIGHTS[e.more]} than ${WEIGHTS[e.less]}`;
    case "no_preference":
      return `Doesn't mind about ${WEIGHTS[e.feature]}`;
    case "time_tradeoff":
      return `${e.accept ? "Would" : "Would not"} pay ${yen(e.yen)} more a month to save ${String(e.minutes)} minutes each way`;
    case "amenity_tradeoff":
      return `${e.accept ? "Would" : "Would not"} pay ${yen(e.yen)} more a month for ${WEIGHTS[e.feature]}`;
    case "household":
      return "About your household";
    case "choose_home":
      return `Chose one home over ${e.over.length === 1 ? "another" : `${String(e.over.length)} others`}`;
    case "reject_home":
      return e.reason ? `Turned down a home: ${REASONS[e.reason]}` : "Turned down a home";
    case "pick_style":
      return "Chose the photos that felt most like home";
    case "style_word":
      return `${e.sign === 1 ? "Likes" : "Doesn't like"} a ${e.word} look`;
  }
}

function areaIds(item: MemoryItem | null): string[] {
  if (item?.kind !== "evidence") return [];
  const e = item.evidence;
  switch (e.type) {
    case "prefer_area":
      return [e.a, e.b];
    case "pick_from_set":
      return [e.chosen, ...e.set];
    case "reject_area":
      return [e.rejected];
    case "rank_areas":
      return e.ranked;
    case "like_area":
    case "dislike_area":
    case "viewed_area":
      return [e.area];
    default:
      return [];
  }
}

async function areaNames(pool: DbPool, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await rowsOf<{ id: string; name: string }>(
    pool,
    `SELECT locality_id AS id, coalesce(name_en, name_ja) AS name FROM public.localities
     WHERE locality_id = ANY($1::text[])`,
    [ids],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

export function memoryWords(item: MemoryItem | null, area: (id: string) => string): string {
  if (item === null) return UNREADABLE;
  if (item.kind === "evidence") return evidenceWords(item.evidence, area);
  const [trait] = traitsOf(item.profile);
  return trait ? traitWords(trait) : UNREADABLE;
}

const ParamsSchema = z.object({ id: z.uuid() });

export interface MemoriesRouteDeps {
  pool: DbPool;
  memories?: Memories;
}

export function registerMemoriesRoute(app: FastifyInstance, deps: MemoriesRouteDeps): void {
  const memories = deps.memories ?? createMemories(deps.pool);

  app.get("/v1/me/memories", async (request) => {
    const account = await requireAccount(request);
    const read = (await memories.list(account.id)).map((memory) => ({
      ...memory,
      item: readItem(memory.item),
    }));
    const names = await areaNames(deps.pool, [...new Set(read.flatMap((m) => areaIds(m.item)))]);
    const area = (id: string): string => names.get(id) ?? "an area";
    return {
      memories: read.map(({ id, item, sourceSession, createdAt }) => ({
        id,
        words: memoryWords(item, area),
        quote: item?.kind === "evidence" ? (item.evidence.quote ?? null) : null,
        sourceSession,
        createdAt,
      })),
    };
  });

  app.delete("/v1/me/memories", async (request, reply) => {
    const account = await requireAccount(request);
    for (const { id } of await memories.list(account.id)) await memories.forget(account.id, id);
    return reply.status(204).send();
  });

  app.delete("/v1/me/memories/:id", async (request, reply) => {
    const account = await requireAccount(request);
    const { id } = parseOrThrow(ParamsSchema, request.params);
    if (!(await memories.forget(account.id, id))) {
      throw new ApiError(404, "MEMORY_NOT_FOUND", "Unknown memory");
    }
    return reply.status(204).send();
  });
}
