import { factsIn, type FactValues } from "../../contracts/facts.js";
import type { Fee, FeeKey, Fees } from "../../contracts/fees.js";
import type { HouseCard, ReadResult, ReadRoom, StationStop } from "../../contracts/hunt.js";
import {
  addressIn,
  advertiserIn,
  availableFromIn,
  bedroomsOf,
  bedroomSizesIn,
  buildingNameIn,
  builtYearIn,
  feeYen,
  floorIn,
  hasYen,
  layoutIn,
  minMonthsIn,
  moneyIn,
  nextUpdateIn,
  plain,
  roomNumberIn,
  sizeIn,
  statedFreeIn,
  statusIn,
  stopsIn,
  tatamiIn,
  termMonthsIn,
  tokyoDay,
  updatedOnIn,
  type Money,
} from "./fields.js";
import type { Block, Doc } from "./tree.js";

export interface Found extends ReadResult {
  // The words each row was read from.
  sources: Map<ReadRoom | HouseCard, string>;
}

interface Reading {
  money: Money;
  // Rent values that differ, and how often a rent is written.
  rents: number;
  written: number;
  isRange: boolean;
  facts: number;
  holdsHome: boolean;
}

interface Page extends Doc {
  now: Date;
  url: string;
  readings: Map<string, Reading | null>;
  order: Map<Block, number>;
}

interface Kind {
  blocks: Block[];
  repeats: boolean;
}

const LONGEST_ROW = 15_000;
const FEE_NAMES: readonly FeeKey[] = ["common", "utilities", "deposit", "key_money"];

const textOf = (page: Page, block: Block): string => page.text.slice(block.start, block.end);
const isIn = (inner: Block, outer: Block): boolean =>
  inner !== outer &&
  inner.start >= outer.start &&
  inner.end <= outer.end &&
  !isParent(outer, inner);
function isParent(outer: Block, inner: Block): boolean {
  for (let at = outer.parent; at; at = at.parent) if (at === inner) return true;
  return false;
}

function readingOf(page: Page, block: Block): Reading | null {
  const key = `${block.start}:${block.end}`;
  const known = page.readings.get(key);
  if (known !== undefined) return known;
  const reading =
    block.end - block.start > LONGEST_ROW ? null : readText(textOf(page, block), page.now);
  page.readings.set(key, reading);
  return reading;
}

function readText(text: string, now: Date): Reading | null {
  if (!hasYen(text)) return null;
  const money = moneyIn(text);
  const hasFee = FEE_NAMES.some((key) => money.fees[key]);
  const hasSize = sizeIn(text) !== null || tatamiIn(text) !== null;
  const hasLayout = layoutIn(text) !== null;
  const status = statusIn(text);
  const hasDate = availableFromIn(text, now) !== null;
  const facts = [hasFee, hasSize, hasLayout, status !== null, hasDate].filter(Boolean).length;
  const rents = new Set(money.rents.map((r) => `${r.from}:${r.to}`)).size;
  return {
    money,
    rents,
    written: money.rents.length,
    isRange: money.rents.some((r) => r.to !== r.from),
    facts,
    holdsHome: rents > 0 && (hasFee || hasSize || hasLayout || status !== null),
  };
}

// ---- Finding the repeated block ----

const shapeOf = (block: Block): string => {
  const kinds = new Set(
    block.kids.map(
      (kid) => `${kid.tag}(${[...new Set(kid.kids.map((k) => k.tag))].sort().join()})`,
    ),
  );
  return `${block.tag}|${[...kinds].sort().join(";")}`;
};

function kindsOf(blocks: readonly Block[]): Kind[] {
  const kinds = new Map<string, Kind & { parents: Set<Block | null> }>();
  const add = (key: string, block: Block): void => {
    const kind = kinds.get(key) ?? { blocks: [], repeats: false, parents: new Set() };
    kind.repeats ||= kind.parents.has(block.parent);
    kind.parents.add(block.parent);
    kind.blocks.push(block);
    kinds.set(key, kind);
  };
  for (const block of blocks) {
    if (block.cls) add(`class ${block.tag}.${block.cls}`, block);
    add(`shape ${shapeOf(block)}`, block);
  }
  const repeated = [...kinds.values()].filter((kind) => kind.repeats);
  if (repeated.length) return repeated;
  // A short list where each row is built a little differently still shares its tag and parent.
  const siblings = new Map<Block | null, Block[]>();
  for (const block of blocks)
    siblings.set(block.parent, [...(siblings.get(block.parent) ?? []), block]);
  return [...siblings.values()].flatMap((all) =>
    [...new Set(all.map((b) => b.tag))].map((tag) => ({
      blocks: all.filter((b) => b.tag === tag),
      repeats: true,
    })),
  );
}

// Blocks come in reading order, so a wrapper is always followed by what it holds.
const withoutWrappers = (blocks: readonly Block[]): Block[] =>
  blocks.filter((block, i) => !blocks[i + 1] || !isIn(blocks[i + 1]!, block));

const FEATURED = /おすすめ|オススメ|ピックアップ|注目|新着|\b(?:recommended|featured|pick ?up)\b/iu;

function headingBefore(page: Page, block: Block): string {
  for (let at: Block | null = block; at?.parent; at = at.parent) {
    const siblings: Block[] = at.parent.kids;
    for (let i = siblings.indexOf(at) - 1; i >= 0 && i > siblings.indexOf(at) - 40; i -= 1)
      if (/^h[1-6]$/.test(siblings[i]!.tag)) return textOf(page, siblings[i]!);
  }
  return "";
}

function score(page: Page, blocks: readonly Block[], stated: readonly number[]): number {
  const readings = blocks.map((block) => readingOf(page, block)!);
  const facts = readings.reduce((sum, r) => sum + r.facts, 0) / blocks.length;
  const differ = new Set(blocks.map((block) => plain(textOf(page, block)))).size / blocks.length;
  const several = readings.filter((r) => r.rents > 1).length > blocks.length / 2 ? 0.35 : 1;
  const matches = stated.includes(blocks.length) ? 3 : 1;
  const featured = FEATURED.test(headingBefore(page, blocks[0]!)) ? 0.4 : 1;
  return blocks.length ** 0.6 * (1 + facts) ** 1.6 * differ * several * matches * featured;
}

function bestKind(page: Page, blocks: readonly Block[], stated: readonly number[]): Block[] {
  let best: { blocks: Block[]; score: number } = { blocks: [], score: 0 };
  for (const kind of kindsOf(blocks)) {
    const inner = withoutWrappers(kind.blocks);
    if (inner.length < 2) continue;
    const value = score(page, inner, stated);
    if (value > best.score) best = { blocks: inner, score: value };
  }
  return best.blocks;
}

// ---- One row's facts ----

const NOT_THE_ROOM =
  /inquir|contact|toiawase|favou?rite|bookmark|login|signup|register|\bmap\b|\/map|line\.me|facebook|twitter|instagram|print/i;
const DETAIL_WORDS = /詳細|詳しく|\b(?:details?|view|more)\b/iu;

function webAddress(href: string | null, base: string): string | null {
  if (!href || /^\s*(?:#|javascript:|tel:|mailto:|data:)/i.test(href)) return null;
  try {
    const url = new URL(href, base || undefined);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

const insideOf = (page: Page, block: Block): Block[] => {
  const from = page.order.get(block)!;
  const inside: Block[] = [];
  for (let i = from; i < page.blocks.length; i += 1) {
    if (i > from && page.blocks[i]!.start >= block.end) break;
    inside.push(page.blocks[i]!);
  }
  return inside;
};

// Only a link in the block, or one wrapped round it alone. Never the nearest one.
function linkOf(
  page: Page,
  block: Block,
  inside: readonly Block[],
  rows: readonly Block[],
): string | null {
  for (let at = block.parent, level = 0; at && level < 3; at = at.parent, level += 1) {
    if (at.tag !== "a") continue;
    const wraps = at;
    if (!rows.some((row) => row !== block && isIn(row, wraps)))
      return webAddress(at.href, page.url);
  }
  const links = inside
    .filter((b) => b.tag === "a")
    .map((b) => ({ url: webAddress(b.href, page.url), text: plain(textOf(page, b)), b }))
    .filter((link) => link.url && !NOT_THE_ROOM.test(link.url));
  const different = new Set(links.map((link) => link.url));
  if (different.size === 1) return links[0]!.url;
  const detail = new Set(links.filter((link) => DETAIL_WORDS.test(link.text)).map((l) => l.url));
  if (detail.size === 1) return [...detail][0]!;
  const heading = links.find((link) => /^h[1-6]$/.test(link.b.parent?.tag ?? ""));
  return heading?.url ?? null;
}

const PLAN = /間取|平面図|floor ?-?plan|madori|\/plans?[/_.-]/iu;
const DECORATION = /\.svg|icon|logo|btn|button|spacer|blank|loading|banner|noimage|no_image/i;

interface Pictures {
  planUrl: string | null;
  previewUrl: string | null;
  photos: { url: string; label: string }[] | null;
}

function picturesIn(page: Page, inside: readonly Block[]): Pictures {
  const pictures = new Map<string, string>();
  for (const block of inside) {
    const url = block.tag === "img" ? webAddress(block.src, page.url) : null;
    if (url && !DECORATION.test(url) && !pictures.has(url)) pictures.set(url, plain(block.alt));
  }
  const all = [...pictures].map(([url, label]) => ({ url, label }));
  const plan = all.find((p) => PLAN.test(p.label) || PLAN.test(p.url));
  const photos = all.filter((p) => !PLAN.test(p.label) && !PLAN.test(p.url));
  return {
    planUrl: plan?.url ?? null,
    previewUrl: photos[0]?.url ?? null,
    photos: photos.length ? photos : null,
  };
}

const MAX_NAME = 60;
const NOT_A_NAME =
  /一覧|空室|お部屋|募集|物件情報|物件概要|詳細|賃貸|検索|\b(?:rooms|list|listings|availability|vacancies|apartments|details)\b/iu;

function headingIn(page: Page, inside: readonly Block[]): string | null {
  const named = (blocks: readonly Block[]): string | null => {
    for (const block of blocks) {
      const text = plain(textOf(page, block));
      if (text && text.length <= MAX_NAME && !hasYen(text) && !DETAIL_WORDS.test(text)) return text;
    }
    return null;
  };
  return (
    named(inside.filter((b) => /^h[1-6]$/.test(b.tag))) ??
    named(inside.filter((b) => b.tag === "a" || b.tag === "strong" || b.tag === "b"))
  );
}

interface Surroundings {
  text: string;
  name: string | null;
}

const PLACE_REACH = 4_000;

// The words around a room that belong to its building: from the row outwards, only as far as the
// first level that says where the building is.
function surroundingsOf(page: Page, block: Block, holdsRows: ReadonlySet<Block>): Surroundings {
  const levels: Block[][] = [];
  for (let at = block; at.parent; at = at.parent) {
    const siblings = at.parent.kids.filter((kid) => !kid.left);
    const here = siblings.indexOf(at);
    const own: Block[] = [];
    for (let i = here - 1; i >= 0 && !holdsRows.has(siblings[i]!); i -= 1)
      own.unshift(siblings[i]!);
    if (siblings.filter((kid) => holdsRows.has(kid)).length === 1)
      own.push(...siblings.slice(here + 1));
    levels.push(own);
    const text = own.map((b) => textOf(page, b)).join("\n");
    if (text.length > PLACE_REACH) break;
    if (addressIn(text) === null && !stopsIn(text).length) continue;
    const near = levels.flat();
    const heading = near.filter((b) => b.end <= block.start).flatMap((b) => insideOf(page, b));
    const titles = heading
      .filter((b) => /^h[1-4]$/.test(b.tag) && !NOT_A_NAME.test(textOf(page, b)))
      .reverse();
    return {
      text: near.map((b) => textOf(page, b)).join("\n"),
      name: headingIn(page, titles),
    };
  }
  return { text: "", name: null };
}

function feesOf(money: Money, rentYen: number, at: string): Partial<Fees> | null {
  const fees: Partial<Fees> = {};
  for (const [key, amount] of Object.entries(money.fees) as [FeeKey, Money["fees"][FeeKey]][]) {
    if (!amount) continue;
    const yen = feeYen(amount, rentYen);
    let fee: Fee = { state: "unknown" };
    if (yen === "zero") fee = { state: "zero", from: "listing", at };
    else if (yen !== null) fee = { state: "known", yen, from: "listing", at };
    fees[key] = fee;
  }
  return Object.keys(fees).length ? fees : null;
}

function factsOf(text: string, around: string, numbers: Partial<FactValues>): FactValues {
  const facts: FactValues = { ...factsIn(around), ...factsIn(text) };
  for (const [key, value] of Object.entries(numbers))
    if (typeof value === "number") facts[key as keyof FactValues] = value;
  return facts;
}

const walkOf = (stops: readonly StationStop[]): number | undefined => {
  const walks = stops.map((s) => s.walkMinutes).filter((m): m is number => m !== null);
  return walks.length ? Math.min(...walks) : undefined;
};

const withoutRoomNumber = (name: string): string | null =>
  name.replace(/\s*[A-Z]?-?\d{1,4}[A-Z]?\s*号室?.*$/u, "") || null;

const ROOM_WORDS = /^(?:room|no\.?|部屋|\d|[A-Z]?-?\d+)|号室?$/iu;

function firstNumberCell(page: Page, block: Block): string | null {
  const first = block.kids.find((kid) => plain(textOf(page, kid)));
  const text = first ? plain(textOf(page, first)).replace(/^[^:]*: /u, "") : "";
  return /^(?:[A-Z]-?)?\d{1,4}[A-Z]?$/u.test(text) ? text : null;
}

function roomOf(page: Page, block: Block, rows: readonly Block[], around: Surroundings): ReadRoom {
  const text = textOf(page, block);
  const money = readingOf(page, block)!.money;
  const inside = insideOf(page, block);
  const rentYen = money.rents[0]!.from;
  const heading = headingIn(page, inside);
  const ownStops = stopsIn(text);
  const stops = ownStops.length ? ownStops : stopsIn(around.text);
  const layout = layoutIn(text);
  const sizeSqm = sizeIn(text);
  const bedroomsTatami = bedroomSizesIn(text);
  const availableFrom = availableFromIn(text, page.now);
  const status = statusIn(text) ?? statusFrom(availableFrom, page.now);
  const floor = floorIn(text);
  const builtYear = builtYearIn(text, page.now) ?? builtYearIn(around.text, page.now);
  const headingIsRoom = heading !== null && (around.name !== null || ROOM_WORDS.test(heading));
  const number = roomNumberIn(text) ?? firstNumberCell(page, block);
  const ownName = heading === null ? null : withoutRoomNumber(heading);
  return {
    label: number ?? (headingIsRoom ? heading : null),
    layout,
    sizeSqm,
    tatami: bedroomsTatami?.length === 1 ? bedroomsTatami[0]! : tatamiIn(text),
    rentYen,
    fees: feesOf(money, rentYen, page.now.toISOString()),
    statedTotalYen: money.totalYen,
    status,
    availableFrom,
    stops: stops.length ? stops : null,
    address: addressIn(text) ?? addressIn(around.text),
    url: linkOf(page, block, inside, rows),
    facts: factsOf(text, around.text, {
      size_sqm: sizeSqm ?? undefined,
      bedrooms: bedroomsOf(layout) ?? undefined,
      floor: floor ?? undefined,
      built_year: builtYear ?? undefined,
      walk_minutes: walkOf(stops),
    }),
    bedroomsTatami,
    ...picturesIn(page, inside),
    advertiser: advertiserIn(text),
    updatedOn: updatedOnIn(text, page.now),
    buildingName: buildingNameIn(text) ?? around.name ?? (headingIsRoom ? null : ownName),
    builtYear,
    floor,
    minMonths: minMonthsIn(text) ?? minMonthsIn(around.text),
    termMonths: termMonthsIn(text) ?? termMonthsIn(around.text),
    nextUpdateOn: nextUpdateIn(text, page.now),
  };
}

function statusFrom(availableFrom: string | null, now: Date): "open" | "soon" | null {
  if (!availableFrom) return null;
  return availableFrom > tokyoDay(now) ? "soon" : "open";
}

function houseOf(page: Page, block: Block, rows: readonly Block[]): HouseCard | null {
  const text = textOf(page, block);
  const { rents } = readingOf(page, block)!.money;
  const inside = insideOf(page, block);
  const name = buildingNameIn(text) ?? headingIn(page, inside);
  const url = linkOf(page, block, inside, rows);
  if (!name || !url || !rents.length) return null;
  const tops = rents.map((r) => r.to);
  const stops = stopsIn(text);
  return {
    name,
    rentFromYen: Math.min(...rents.map((r) => r.from)),
    rentToYen: tops.includes(null) ? null : Math.max(...(tops as number[])),
    stops,
    facts: factsOf(text, "", {
      built_year: builtYearIn(text, page.now) ?? undefined,
      walk_minutes: walkOf(stops),
    }),
    url,
    status: statusIn(text),
  };
}

// ---- The whole page ----

const shortened = (text: string): string => plain(text).slice(0, 200);

function whyNotOneRoom(reading: Reading | null): string | null {
  if (!reading || !reading.rents) return "no clear rent";
  if (reading.rents > 1) return "several rents in one row";
  if (reading.money.doubt) return reading.money.doubt;
  return reading.isRange ? "a rent range, not one rent" : null;
}

// A building that holds several rents is opened, and its rooms are read instead.
function opened(page: Page, block: Block, stated: readonly number[], level = 0): Block[] {
  const reading = readingOf(page, block);
  if (!reading || reading.written < 2 || level > 4) return [block];
  const inside = insideOf(page, block)
    .slice(1)
    .filter((b) => readingOf(page, b)?.holdsHome);
  const rooms = bestKind(page, inside, stated);
  const all = withSiblings(page, rooms);
  const held = all.reduce((sum, b) => sum + readingOf(page, b)!.written, 0);
  if (all.length < 2 || held < reading.written) return [block];
  return all.flatMap((b) => opened(page, b, stated, level + 1));
}

const lookOf = (block: Block): string => (block.cls ? `${block.tag}.${block.cls}` : shapeOf(block));

function looksByParent(blocks: readonly Block[]): Map<Block, Set<string>> {
  const looks = new Map<Block, Set<string>>();
  for (const block of blocks)
    if (block.parent)
      looks.set(block.parent, (looks.get(block.parent) ?? new Set()).add(lookOf(block)));
  return looks;
}

// Rows beside the chosen ones that hold a home but carry another class, such as a sale mark.
function withSiblings(page: Page, blocks: readonly Block[]): Block[] {
  const chosen = new Set(blocks);
  for (const [parent, looks] of looksByParent(blocks))
    for (const kid of parent.kids) {
      const reading = kid.left ? null : readingOf(page, kid);
      const alike = looks.has(lookOf(kid)) && reading !== null && reading.rents > 0;
      const sameTag = blocks.some((b) => b.parent === parent && b.tag === kid.tag);
      if (alike || (sameTag && reading?.holdsHome)) chosen.add(kid);
    }
  return withoutWrappers([...chosen].sort((a, b) => a.start - b.start || b.end - a.end));
}

// Rows of the same list that show money but hold no home we can read. They are counted as dropped.
function unread(page: Page, blocks: readonly Block[]): Block[] {
  const chosen = new Set(blocks);
  const rows: Block[] = [];
  for (const [parent, looks] of looksByParent(blocks))
    for (const kid of parent.kids) {
      const isWrapper = blocks.some((b) => isIn(b, kid));
      if (
        !kid.left &&
        !chosen.has(kid) &&
        !isWrapper &&
        looks.has(lookOf(kid)) &&
        hasYen(textOf(page, kid))
      )
        rows.push(kid);
    }
  return rows;
}

const hasNamedCells = (block: Block): boolean => block.kids.some((kid) => kid.name !== null);

const isClear = (reading: Reading | null): boolean =>
  reading !== null && reading.holdsHome && whyNotOneRoom(reading) === null;

// "Average rent for a 1K: 98,000円" has a layout and money, but no price of a room.
function isAboutElse(page: Page, block: Block): boolean {
  // One row of a room's own table may name its size beside the price of a parking space.
  if (block.tag === "tr") return false;
  const money = readingOf(page, block)?.money;
  const hasPrice = money && (money.rents.length > 0 || FEE_NAMES.some((key) => money.fees[key]));
  return money !== undefined && !hasPrice && mayBeHome(page, block);
}

// The largest part of the page round one rent that still speaks of that rent alone.
function widened(page: Page, block: Block, avoid: readonly Block[]): Block {
  let whole = block;
  // A row under column headings is one room, and the rest of its table is not.
  if (hasNamedCells(block)) return block;
  for (let at = block.parent; at; at = at.parent) {
    const outer = at;
    if (avoid.some((b) => isIn(b, outer) || b === outer)) break;
    if (at.kids.some((kid) => !kid.left && kid !== whole && isAboutElse(page, kid))) break;
    // Going wider must not blur what is already known, such as a size.
    if (!isClear(readingOf(page, at)) || readingOf(page, at)!.facts < readingOf(page, whole)!.facts)
      break;
    whole = at;
  }
  return whole;
}

const detail = (page: Page, block: Block): number => {
  const reading = readingOf(page, block)!;
  return reading.facts + Object.keys(reading.money.fees).length;
};

function singleRooms(page: Page, homes: readonly Block[], avoid: readonly Block[]): Block[] {
  const clear = homes.filter(
    (b) => isClear(readingOf(page, b)) && !avoid.some((a) => isIn(a, b) || isIn(b, a) || a === b),
  );
  const whole = new Set(withoutWrappers(clear).map((b) => widened(page, b, avoid)));
  return withoutWrappers([...whole]);
}

function onlyRoom(page: Page, homes: readonly Block[]): { room: Block | null; others: Block[] } {
  const ranked = singleRooms(page, homes, [])
    .map((block) => ({ block, detail: detail(page, block), rent: rentOf(page, block) }))
    .sort((a, b) => b.detail - a.detail);
  const [first, ...rest] = ranked;
  if (!first) return { room: null, others: [] };
  const rival = rest.find((r) => r.rent !== first.rent && r.detail > first.detail - 2);
  if (rival) return { room: null, others: ranked.map((r) => r.block) };
  return { room: first.block, others: [] };
}

const rentOf = (page: Page, block: Block): number => readingOf(page, block)!.money.rents[0]!.from;

// A page about one room may list others below it. Its own table says far more than their cards.
function mainRoom(page: Page, homes: readonly Block[], rows: readonly Block[]): Block | null {
  const usual = rows.reduce((sum, b) => sum + detail(page, b), 0) / rows.length;
  const before = singleRooms(page, homes, rows).filter((b) => b.end <= rows[0]!.start);
  const [main, ...rest] = before.filter((b) => {
    const { fees } = readingOf(page, b)!.money;
    const named = FEE_NAMES.filter((key) => fees[key]).length;
    return named >= 3 && sizeIn(textOf(page, b)) !== null && detail(page, b) >= usual + 1;
  });
  return main && !rest.length ? main : null;
}

// Money next to a size or a layout, though no rent could be made out.
function mayBeHome(page: Page, block: Block): boolean {
  const reading = readingOf(page, block);
  if (!reading) return false;
  const text = textOf(page, block);
  return sizeIn(text) !== null || layoutIn(text) !== null;
}

export function findRooms(doc: Doc, url: string, now: Date): Found {
  const order = new Map(doc.blocks.map((block, i) => [block, i]));
  const page: Page = { ...doc, now, url, readings: new Map(), order };
  const homes = page.blocks.filter((b) => readingOf(page, b)?.holdsHome);
  const stated = statedFreeIn(page.text);
  let blocks = withSiblings(page, bestKind(page, homes, stated));
  const main =
    blocks.length && !stated.includes(blocks.length) ? mainRoom(page, homes, blocks) : null;
  const found: Found = {
    rooms: [],
    houses: [],
    statedFree: null,
    rejected: [],
    sources: new Map(),
  };
  const reject = (block: Block, why: string): void => {
    found.rejected.push({ why, text: shortened(textOf(page, block)) });
  };

  // Other rooms of the same building are rooms too; other homes are not.
  const sameBuilding =
    main &&
    /(?:この|同じ|本)(?:建物|物件|ハウス)|this (?:building|house)/iu.test(
      headingBefore(page, blocks[0]!),
    );
  if (main) blocks = sameBuilding ? [main, ...blocks] : [main];
  if (!blocks.length) {
    const { room, others } = onlyRoom(page, homes);
    others.forEach((block) => reject(block, "two different rents on a page about one room"));
    if (!room && !others.length)
      for (const block of withoutWrappers(page.blocks.filter((b) => mayBeHome(page, b))))
        reject(block, whyNotOneRoom(readingOf(page, block)) ?? "no clear room");
    blocks = room ? [room] : [];
  }

  const ranges = blocks.filter((b) => readingOf(page, b)!.isRange).length;
  const areHouses = ranges > 0 && ranges >= blocks.length / 2;
  const isList = blocks.length > 1 || (blocks[0] !== undefined && hasNamedCells(blocks[0]));
  const skipped = main || !isList ? [] : unread(page, blocks);
  if (!areHouses) blocks = blocks.flatMap((block) => opened(page, block, stated));
  skipped.forEach((block) => reject(block, "no clear rent"));

  const holdsRows = new Set<Block>();
  for (const block of blocks)
    for (let at: Block | null = block; at && !holdsRows.has(at); at = at.parent) holdsRows.add(at);

  for (const block of blocks) {
    if (areHouses) {
      const house = houseOf(page, block, blocks);
      if (house) {
        found.houses.push(house);
        found.sources.set(house, textOf(page, block));
      } else reject(block, "a house without a name or a link");
      continue;
    }
    const why = whyNotOneRoom(readingOf(page, block));
    if (why) {
      reject(block, why);
      continue;
    }
    const room = roomOf(page, block, blocks, surroundingsOf(page, block, holdsRows));
    found.rooms.push(room);
    found.sources.set(room, textOf(page, block));
  }
  if (found.rooms.length === 1) nameFromTitle(page, found.rooms[0]!);
  addLinkedPictures(page, found.rooms, holdsRows);
  found.statedFree = areHouses ? null : statedOutside(page, blocks);
  return found;
}

function nameFromTitle(page: Page, room: ReadRoom): void {
  const heading = page.blocks.find((b) => b.tag === "h1");
  const title = heading ? plain(textOf(page, heading)) : "";
  if (!title || title.length > MAX_NAME || NOT_A_NAME.test(title)) return;
  room.label ??= roomNumberIn(title);
  room.buildingName ??= withoutRoomNumber(title);
}

// A picture outside every row belongs to a room only when its own link names that room.
function addLinkedPictures(page: Page, rooms: ReadRoom[], holdsRows: ReadonlySet<Block>): void {
  const byUrl = new Map<string, ReadRoom | null>();
  for (const room of rooms) if (room.url) byUrl.set(room.url, byUrl.has(room.url) ? null : room);
  for (const link of page.blocks) {
    if (link.tag !== "a" || holdsRows.has(link)) continue;
    const room = byUrl.get(webAddress(link.href, page.url) ?? "");
    if (!room || (room.photos && room.planUrl)) continue;
    const { planUrl, photos, previewUrl } = picturesIn(page, insideOf(page, link));
    room.planUrl ??= planUrl;
    room.photos ??= photos;
    room.previewUrl ??= previewUrl;
  }
}

function statedOutside(page: Page, blocks: readonly Block[]): number | null {
  let outside = "";
  let from = 0;
  for (const block of blocks) {
    outside += `${page.text.slice(from, block.start)}\n`;
    from = Math.max(from, block.end);
  }
  const stated = statedFreeIn(outside + page.text.slice(from));
  // The same words over each building speak of that building, not of the page.
  return stated.length === 1 ? stated[0]! : null;
}
