import {
  FACTS,
  FactKeySchema,
  HomeKindSchema,
  aliasKey,
  askableWishes,
  isAboutResidents,
  romanizedKey,
  turnsOthersAway,
} from "@tokyo/shared";
import type { Anchor, FactKey, HomeKind, HomeWants, Party, Profile, Wish } from "@tokyo/shared";
import { destinationCalled, resolveStops, stationBook } from "@tokyo/shared/server";
import type { Station, StationBook } from "@tokyo/shared/server";
import { z } from "zod";

import { homeDb } from "../db.js";
import { omit } from "../lib/omit.js";
import { searchAreas } from "./area-name-match.js";
import { areaById } from "./feature-store.js";
import { LimitInputSchema, limitOf, settleLimit } from "./limits.js";
import { ToolFailure } from "./tool-types.js";
import type { ToolContext } from "./tool-types.js";

const DEFAULT_WALK_MINUTES = 15;
const MAX_OPEN_WISHES = 10;
const OLDEST_YEAR = 1850;

const CLEARABLE = [
  "types",
  "layouts",
  "stayMonths",
  "moveInBudget",
  "moveInBy",
  "areas",
  "places",
  "asCheapAsPossible",
  "maxDeposit",
  "maxKeyMoney",
  "party",
] as const;

export const HomeInputSchema = z
  .object({
    types: z.array(HomeKindSchema).max(3).optional(),
    layouts: z.array(z.string().min(2).max(12)).min(1).max(8).optional(),
    stayMonths: z.number().int().min(1).max(120).optional(),
    moveInBudget: LimitInputSchema.optional(),
    moveInBy: z.iso.date().optional(),
    areas: z.array(z.string().min(1).max(100)).max(20).optional(),
    places: z
      .array(
        z
          .object({
            name: z.string().min(1).max(100),
            maxWalk: z.number().int().positive().max(60).default(DEFAULT_WALK_MINUTES),
            withinKm: z.number().positive().max(10).optional(),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    wishes: z
      .array(
        z
          .object({
            fact: FactKeySchema,
            strength: z.enum(["must", "want", "want_a_lot", "avoid"]),
            min: z.number().optional(),
            max: z.number().optional(),
          })
          .strict(),
      )
      .max(30)
      .optional(),
    removeWishes: z.array(z.string()).max(30).optional(),
    maxAgeYears: z.number().int().min(0).max(100).optional(),
    openWishes: z.array(z.string().min(1).max(200)).max(MAX_OPEN_WISHES).optional(),
    removeOpenWishes: z.array(z.string()).max(MAX_OPEN_WISHES).optional(),
    asCheapAsPossible: z.boolean().optional(),
    maxDeposit: limitOf(z.number().nonnegative()).optional(),
    maxKeyMoney: limitOf(z.number().nonnegative()).optional(),
    party: z
      .object({
        people: z.number().int().min(1).max(6).optional(),
        bedrooms: z.number().int().min(1).max(8).optional(),
        ownDoors: z.boolean().optional(),
        moneyIs: z.enum(["each", "total"]).optional(),
        maxGapDays: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    clear: z.array(z.enum(CLEARABLE)).optional(),
  })
  .strict();
export type HomeInput = z.output<typeof HomeInputSchema>;

export interface TakenAs {
  said: string;
  used: string;
}

export const today = (now = Date.now()): string =>
  new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" });
const thisYear = (): number => Number(today().slice(0, 4));

// Layouts. The home search takes them by name; the area search has its own few.

interface Layout {
  name: string;
  bedrooms: number;
  hasDining: boolean;
}

function readLayout(text: string): Layout | null {
  const tidy = text
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (/^(?:STUDIO|ONEROOM|ワンルーム)$/.test(tidy)) {
    return { name: "1R", bedrooms: 1, hasDining: false };
  }
  // How the area search names two-room homes.
  if (tidy === "2K_2DK") return { name: "2K", bedrooms: 2, hasDining: false };
  const match = /^([1-9])(R|S?L?D?K)$/.exec(tidy);
  if (!match) return null;
  return { name: tidy, bedrooms: Number(match[1]), hasDining: tidy.includes("D") };
}

function areaLayoutId({ name, bedrooms, hasDining }: Layout): string {
  if (bedrooms === 1) return hasDining && !name.includes("L") ? "1DK" : name.replace("S", "");
  if (bedrooms === 2) return name.includes("L") ? "2LDK" : "2K_2DK";
  return "3LDK";
}

interface LayoutWants {
  names: string[];
  layout: string | undefined;
  wishes: Wish[];
  fewestBedrooms: number;
}

function wantsFromLayouts(names: readonly string[], ctx: ToolContext): LayoutWants {
  const layouts = names.map((name) => {
    const layout = readLayout(name);
    if (layout) return layout;
    throw new ToolFailure("unknown_layout", `Unknown layout "${name}".`, {
      examples: ["1R", "1K", "1DK", "1LDK", "2DK", "2LDK", "3LDK"],
    });
  });
  const sizes = ctx.features.params.layoutAreaSqm;
  const [largest] = layouts
    .map(areaLayoutId)
    .filter((id) => sizes[id] !== undefined)
    .sort((a, b) => sizes[b]! - sizes[a]!);
  const fewest = Math.min(...layouts.map((l) => l.bedrooms));
  const isOneBedroom = layouts.every((l) => l.bedrooms === 1);
  const wishes: Wish[] = [
    { fact: "bedrooms", strength: "must", ...(isOneBedroom ? { max: 1 } : { min: fewest }) },
  ];
  return { layout: largest, names: layouts.map((l) => l.name), wishes, fewestBedrooms: fewest };
}

// Wishes

function checkWish(wish: Wish): Wish {
  if (FACTS[wish.fact].kind !== "number") return omit(wish, ["min", "max"]);
  if (wish.min === undefined && wish.max === undefined) {
    throw new ToolFailure("invalid_input", `A wish about ${wish.fact} needs min or max.`);
  }
  if (wish.fact === "built_year" && (wish.min ?? wish.max ?? 0) < OLDEST_YEAR) {
    throw new ToolFailure(
      "invalid_input",
      "built_year is a year such as 2011. For an age, use maxAgeYears.",
    );
  }
  return wish;
}

function mergeWishes(
  current: readonly Wish[],
  input: HomeInput,
  fromLayouts: readonly Wish[] | null,
): Wish[] {
  const byFact = new Map(current.map((wish) => [wish.fact, wish]));
  if (fromLayouts || input.clear?.includes("layouts")) {
    byFact.delete("bedrooms");
  }
  for (const wish of fromLayouts ?? []) {
    if (!byFact.has(wish.fact)) byFact.set(wish.fact, wish);
  }
  if (input.maxAgeYears !== undefined) {
    byFact.set("built_year", {
      fact: "built_year",
      strength: "must",
      // Adverts give a year, so a new building in January still says last year.
      min: thisYear() - Math.max(1, input.maxAgeYears),
    });
  }
  for (const wish of input.wishes ?? []) {
    if (!turnsOthersAway(wish.fact, wish.strength)) byFact.set(wish.fact, checkWish(wish));
  }
  // Leave for a piano is the stricter of the two, and asking for both only loses silent adverts.
  if (byFact.has("piano_ok")) byFact.delete("instruments_ok");
  for (const fact of input.removeWishes ?? []) byFact.delete(fact as FactKey);
  return [...byFact.values()];
}

// Says only what kind of home it is, which types already holds.
const ONLY_THE_KIND =
  /^(?:an? |my |own |single |private )*(?:(?:bed)?room|place|space)?(?: in)?(?: an?)? ?(?:share ?house|shared house|apartment|flat|シェアハウス(?:の個室)?|個室|private (?:bed)?room)$/i;

function mergeOpenWishes(current: readonly string[], input: HomeInput): string[] {
  const gone = new Set(input.removeOpenWishes);
  const kept = current.filter((wish) => !gone.has(wish));
  const added = (input.openWishes ?? []).filter((wish) => !ONLY_THE_KIND.test(wish.trim()));
  const all = [...new Set([...kept, ...added])];
  if (all.length > MAX_OPEN_WISHES) {
    throw new ToolFailure(
      "invalid_input",
      `At most ${String(MAX_OPEN_WISHES)} open wishes fit. Join two that belong together.`,
      { stored: kept },
    );
  }
  return all;
}

// Places

// One station by name, in either language. A name that could mean two far apart is no answer.
const stationCalled = (book: StationBook, name: string): Station | undefined =>
  resolveStops(book, [{ station: name, walkMinutes: null }], null)[0]?.station;

// A station people travel to, where Matchi has no homes.
async function isOutsideTheWards(ctx: ToolContext, name: string): Promise<boolean> {
  if (wardCalled(ctx, name)) return false;
  const { is } = await destinationCalled(homeDb(ctx.pool), name);
  return is === "around" || is === "past the edge";
}

const plainArea = (name: string): string =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/(?:[\s-]*(?:ward|city|ku)|区)$/, "");

function wardCalled(ctx: ToolContext, name: string): string | undefined {
  const wanted = plainArea(name);
  const isNamed = (known: string | null): boolean => known !== null && plainArea(known) === wanted;
  const ward = ctx.features.areas.find((a) => isNamed(a.ward_name_en) || isNamed(a.ward_name_ja));
  return ward && (ward.ward_name_en ?? ward.ward_name_ja ?? undefined);
}

const storedName = (area: { name_en: string | null; name_ja: string }): string =>
  area.name_en ?? area.name_ja;

// The names the ranking knows this ward or neighbourhood by. People say "Koenji" for both
// Koenjikita and Koenjiminami, so one name can be several.
function areasCalled(ctx: ToolContext, name: string): string[] {
  const wanted = plainArea(name);
  if (wanted === "") return [];
  const { areas, aliases } = ctx.features;
  const isNamed = (known: string | null): boolean => known !== null && plainArea(known) === wanted;
  const byId = areaById(ctx.features, name.trim());
  if (byId) return [storedName(byId)];
  const ward = wardCalled(ctx, name);
  if (ward !== undefined) return [ward];
  const exact = areas.find((a) => isNamed(a.name_en) || isNamed(a.name_ja));
  const others = (aliases ?? [])
    .filter((a) => a.aliasKey === aliasKey(name))
    .flatMap((a) => areaById(ctx.features, a.localityId) ?? []);
  return [...new Set([...(exact ? [exact] : []), ...others].map(storedName))];
}

// "Daikanyama" is stored as "Daikanyamacho".
function areasStarting(ctx: ToolContext, name: string): string[] {
  const [area] = searchAreas(ctx.features.areas, name, 1);
  if (!area) return [];
  const key = romanizedKey(name);
  const isStart =
    (key !== "" && romanizedKey(area.name_en ?? "").startsWith(key)) ||
    area.name_ja.startsWith(name.trim());
  return isStart ? [storedName(area)] : [];
}

type WantedPlace = NonNullable<HomeWants["places"]>[number];

interface Where {
  areas: string[];
  places: WantedPlace[];
  takenAs: TakenAs[];
}

const nameKey = (name: string): string => {
  const plain = name
    .normalize("NFKC")
    .trim()
    .replace(/(?:駅|\s*\b(?:station|sta\.?))$/i, "");
  return romanizedKey(plain) || plain;
};

// Whether a stored name is plainly what the person called it: "Daikanyama" for "Daikanyamacho".
function isSameName(said: string, stored: string): boolean {
  return nameKey(stored).startsWith(nameKey(plainArea(said)));
}

async function findWhere(ctx: ToolContext, input: HomeInput): Promise<Where> {
  const book = await stationBook(homeDb(ctx.pool));
  const where: Where = { areas: [], places: [], takenAs: [] };
  const placeAt = (said: string, reach: Omit<WantedPlace, "name">): boolean => {
    const station = stationCalled(book, said);
    if (!station) return false;
    const isShared = [...book.byId.values()].some(
      (other) => other.nameEn === station.nameEn && other.nameJa !== station.nameJa,
    );
    where.places.push({ name: isShared ? station.nameJa : station.nameEn, ...reach });
    return true;
  };
  const areaAt = (said: string, areas: readonly string[]): boolean => {
    if (areas.length === 0) return false;
    where.areas.push(...areas);
    // A Japanese name can't be compared with an English one; it matched exactly.
    const isJapanese = /[^\p{ASCII}]/u.test(said);
    if (!isJapanese && !areas.every((area) => isSameName(said, area))) {
      where.takenAs.push({ said, used: areas.join(", ") });
    }
    return true;
  };
  // A name nothing matches stays, so the search can go on saying that it doesn't count.
  for (const { name, ...reach } of input.places ?? []) {
    // Omiya to live near is the city, not the few streets of that name in Suginami.
    const found =
      placeAt(name, reach) ||
      ((await isOutsideTheWards(ctx, name)) && where.places.push({ name, ...reach }) > 0) ||
      areaAt(name, areasCalled(ctx, name)) ||
      areaAt(name, areasStarting(ctx, name));
    if (!found) where.places.push({ name, ...reach });
  }
  for (const name of input.areas ?? []) {
    const towns = areasCalled(ctx, name);
    if (towns.length > 0 && (await isOutsideTheWards(ctx, name))) {
      where.areas.push(...towns);
      where.takenAs.push({
        said: name,
        used: `${towns.join(", ")} inside the 23 wards, not the one outside`,
      });
      continue;
    }
    const found =
      areaAt(name, towns) ||
      placeAt(name, { maxWalk: DEFAULT_WALK_MINUTES }) ||
      areaAt(name, areasStarting(ctx, name));
    if (!found) where.places.push({ name, maxWalk: DEFAULT_WALK_MINUTES });
  }
  return where;
}

async function mergeWhere(ctx: ToolContext, kept: HomeWants, input: HomeInput): Promise<Where> {
  const places = kept.places ?? [];
  const areas = kept.areas ?? [];
  if (!input.places && !input.areas) return { places, areas, takenAs: [] };
  const found = await findWhere(ctx, input);
  return {
    places: input.places ? found.places : [...places, ...found.places],
    areas: [...new Set(input.areas ? found.areas : [...areas, ...found.areas])],
    takenAs: found.takenAs,
  };
}

export interface UnusedPlaces {
  notFound: string[];
  // Known, but where Matchi has no homes.
  outside: string[];
}

// Names the person gave that match no station and no area we cover, so they limit nothing.
export async function unusedPlaces(ctx: ToolContext, profile: Profile): Promise<UnusedPlaces> {
  const unused: UnusedPlaces = { notFound: [], outside: [] };
  const names = (profile.home?.places ?? []).map((place) => place.name);
  if (names.length === 0) return unused;
  const book = await stationBook(homeDb(ctx.pool));
  for (const name of names) {
    if (stationCalled(book, name)) continue;
    const isOutside = await isOutsideTheWards(ctx, name);
    (isOutside ? unused.outside : unused.notFound).push(name);
  }
  return unused;
}

const japaneseNames = new WeakMap<StationBook, ReadonlyMap<string, string>>();

// What each station and area is called in Japanese. A name that several share is left out.
export async function placeNames(ctx: ToolContext): Promise<ReadonlyMap<string, string>> {
  const book = await stationBook(homeDb(ctx.pool));
  const kept = japaneseNames.get(book);
  if (kept) return kept;
  const all = new Map<string, Set<string>>();
  const add = (english: string | null, japanese: string): void => {
    if (english) all.set(english, (all.get(english) ?? new Set()).add(japanese));
  };
  for (const station of book.byId.values()) add(station.nameEn, station.nameJa);
  for (const area of ctx.features.areas) add(area.name_en, area.name_ja);
  const names = new Map(
    [...all].flatMap(([english, japanese]) =>
      japanese.size === 1 ? [[english, [...japanese][0]!] as const] : [],
    ),
  );
  japaneseNames.set(book, names);
  return names;
}

// People

// An amount said for everyone, as each one's share, or the other way round.
export function inBasisOf(yen: number, before: Party | undefined, now: Party | undefined): number {
  const isEach = (party: Party | undefined): boolean => party?.moneyIs === "each";
  const together = isEach(before) ? yen * before!.people : yen;
  return isEach(now) ? together / now!.people : together;
}

function mergeParty(
  current: Party | undefined,
  input: HomeInput["party"],
  fewestBedrooms: number,
): Party | undefined {
  const people = input?.people ?? current?.people;
  if (people === undefined) {
    if (!input) return undefined;
    throw new ToolFailure("invalid_input", "party needs people: how many will live there.");
  }
  const party: Party = { moneyIs: "total", maxGapDays: 45, ...current, ...input, people };
  if (people > 1 && !party.ownDoors && fewestBedrooms > 1) party.bedrooms ??= fewestBedrooms;
  // Giving up on own doors doesn't mean sharing a bedroom.
  const gaveUpDoors = current?.ownDoors === true && party.ownDoors === false;
  if (gaveUpDoors) party.bedrooms ??= people;
  return party;
}

// One home with a room for each of them can't be a 1K. Kept together, the two would fit nothing.
function assertRoomForAll(party: Party | undefined, layouts: readonly string[]): void {
  if (!party?.ownDoors || layouts.length === 0) return;
  // The S in 1SLDK is a room that often serves as a bedroom.
  const roomsIn = (name: string): number =>
    (readLayout(name)?.bedrooms ?? Infinity) + (name.includes("S") ? 1 : 0);
  const most = Math.max(...layouts.map(roomsIn));
  if (most >= party.people) return;
  throw new ToolFailure(
    "invalid_input",
    `${layouts.join(" or ")} has no room for each of ${String(party.people)} people (ownDoors). ` +
      "Layouts are for the whole home they share: send bigger ones, or none (clear layouts). " +
      "If they will share a bedroom, send ownDoors false.",
  );
}

const isSameTrip = (a: Anchor, b: Anchor): boolean =>
  a.label === b.label &&
  a.stationId === b.stationId &&
  a.point?.lat === b.point?.lat &&
  a.point?.lon === b.point?.lon;

const samePlace = (a: Anchor, b: Anchor): boolean =>
  a.stationId === b.stationId && a.point?.lat === b.point?.lat && a.point?.lon === b.point?.lon;

// A destination said again without its person is still that person's, not everyone's.
function keepOwner(anchor: Anchor, known: readonly Anchor[]): Anchor {
  if (anchor.person !== undefined) return anchor;
  const owners = new Set(known.filter((k) => samePlace(k, anchor)).map((k) => k.person));
  const [owner] = owners;
  return owners.size === 1 && owner !== undefined ? { ...anchor, person: owner } : anchor;
}

const friendsIn = (party: Party | undefined): number =>
  party?.ownDoors === true && party.people > 1 ? party.people : 0;

// Friends average their travel over everyone, so a destination they all share is one trip each.
export function spreadTrips(
  anchors: readonly Anchor[],
  before: Party | undefined,
  party: Party | undefined,
  known: readonly Anchor[] = [],
): Anchor[] {
  const friends = friendsIn(party);
  const everyoneBefore = friendsIn(before);
  const trips: { trip: Anchor; copies: Anchor[] }[] = [];
  for (const said of anchors) {
    const anchor = keepOwner(said, known);
    const earlier = trips.find(({ trip }) => isSameTrip(trip, anchor));
    // The same person's trip said twice is one trip.
    if (!earlier) trips.push({ trip: anchor, copies: [anchor] });
    else if (!earlier.copies.some((copy) => copy.person === anchor.person))
      earlier.copies.push(anchor);
  }
  return trips.flatMap(({ trip, copies }) => {
    const isEveryones =
      trip.person === undefined || (everyoneBefore > 0 && copies.length >= everyoneBefore);
    if (friends === 0) return isEveryones ? [omit(trip, ["person"])] : copies;
    if (!isEveryones) return copies.filter((copy) => (copy.person ?? 1) <= friends);
    return Array.from({ length: friends }, (_, i) => ({
      ...trip,
      id: i === 0 ? trip.id : `${trip.id}_p${String(i + 1)}`,
      person: i + 1,
    }));
  });
}

// All together

// The fields the person's new words replace.
function stated(
  input: HomeInput,
  before: HomeWants,
  party: Party | undefined,
  message: string,
): Partial<HomeWants> {
  const { stayMonths, moveInBy, asCheapAsPossible } = input;
  const settled = (key: "moveInBudget" | "maxDeposit" | "maxKeyMoney") =>
    input[key] &&
    settleLimit(
      input[key],
      before[key],
      message,
      before[key] && inBasisOf(before[key].value, before.party, party),
    );
  const fields = {
    stayMonths,
    moveInBy,
    asCheapAsPossible,
    moveInBudget: settled("moveInBudget"),
    maxDeposit: settled("maxDeposit"),
    maxKeyMoney: settled("maxKeyMoney"),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

export interface MergedHome {
  home: HomeWants;
  layout: string | undefined;
  takenAs: TakenAs[];
  // Said, but about who lives there, so not kept.
  aboutResidents: string[];
}

export async function mergeHomeWants(
  ctx: ToolContext,
  profile: Profile,
  input: HomeInput,
): Promise<MergedHome> {
  if (input.moveInBy !== undefined && input.moveInBy < today()) {
    throw new ToolFailure("invalid_input", `moveInBy is in the past. Today is ${today()}.`);
  }
  const cleared = input.clear ?? [];
  const aboutResidents = [
    ...(input.openWishes ?? []).filter(isAboutResidents),
    ...(input.wishes ?? [])
      .filter((wish) => turnsOthersAway(wish.fact, wish.strength))
      .map((wish) => `not: ${FACTS[wish.fact].label.toLowerCase()}`),
  ];
  const current: HomeWants = profile.home ?? { types: [] };
  const kept: HomeWants = { types: [], ...omit(current, cleared) };
  const layouts = input.layouts ? wantsFromLayouts(input.layouts, ctx) : null;
  const party = mergeParty(kept.party, input.party, layouts?.fewestBedrooms ?? 0);
  assertRoomForAll(party, layouts?.names ?? kept.layouts ?? []);
  const { places, areas, takenAs } = await mergeWhere(ctx, kept, input);
  // A layout such as 1K is a home of one's own, never a room in a share house.
  const usualTypes: HomeKind[] =
    layouts && kept.types.length === 0 ? ["apartment", "house"] : kept.types;
  const home: HomeWants = {
    ...kept,
    ...stated(input, current, party, ctx.message ?? ""),
    types: input.types ?? usualTypes,
    ...(layouts ? { layouts: layouts.names } : {}),
    places,
    areas,
    wishes: mergeWishes(current.wishes ?? [], input, layouts?.wishes ?? null),
    openWishes: askableWishes(mergeOpenWishes(current.openWishes ?? [], input)),
    ...(party ? { party } : {}),
  };
  const layout = cleared.includes("layouts") ? undefined : profile.layout;
  return { home, layout: layouts?.layout ?? layout, takenAs, aboutResidents };
}
