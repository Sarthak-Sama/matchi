import { FactKeySchema, type FactValues } from "../contracts/facts.js";
import { FEE_KEYS, FeeSchema, UNKNOWN_FEES, type Fees } from "../contracts/fees.js";
import type { Bedroom, HomeKind, RoomStatus, RoomType, SourceKind } from "../contracts/homes.js";
import type { HouseCard, ReadResult, ReadRoom, Site, StationStop } from "../contracts/hunt.js";
import { addressBlock, nameKey, roomNumberKey } from "../homes/same-home.js";

export interface RoomDraft {
  key: string;
  label: string | null;
  roomType: RoomType;
  layout: string | null;
  sizeSqm: number | null;
  floor: number | null;
  rentYen: number;
  fees: Fees;
  status: RoomStatus;
  availableFrom: string | null;
  bedrooms: Bedroom[];
  facts: FactValues;
  minMonths: number | null;
  termMonths: number | null;
  previewUrl: string | null;
  photos: { url: string; label: string }[];
  planUrl: string | null;
  advertiser: string | null;
  updatedOn: string | null;
  // The page is this room's or its house's own, not a list that mentions it.
  own: boolean;
}

export interface HouseDraft {
  key: string;
  url: string;
  name: string;
  operator: string;
  homeType: HomeKind;
  address: string | null;
  stops: StationStop[];
  builtYear: number | null;
  facts: FactValues;
  updatedOn: string | null;
  own: boolean;
  // The page shows every room, so a room it no longer lists is gone.
  complete: boolean;
  rooms: RoomDraft[];
}

export interface PageRead {
  url: string;
  read: ReadResult;
  source: { name: string; kind: SourceKind };
  site: Site | null;
  // Whether the page is about one home or lists several. Worked out from the read when left out.
  page?: "home" | "list";
  // The page of a home that is already stored, whatever address it answered from.
  home?: { houseKey: string; houseUrl: string; roomKey?: string };
}

// A sample site behaves like an operator's own.
const isOperator = ({ kind }: PageRead["source"]): boolean => kind === "owner" || kind === "sample";

const TRACKING = /^(?:utm_|fbclid|gclid|yclid|_ga|ref$)/i;
const NAMES_A_HOME = /(?:id|no|room|code|bk|building|house)$/i;
const SQM_PER_TATAMI = 1.62;

// One home keeps one key however its page was reached. An address that already holds a number drops
// the search it came from.
export function pageKey(address: string): string {
  const url = new URL(address);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const hasNumber = /\d/.test(path);
  const kept = [...url.searchParams]
    .filter(([name]) => !TRACKING.test(name) && (!hasNumber || NAMES_A_HOME.test(name)))
    .sort(([a], [b]) => a.localeCompare(b, "en"));
  const query = new URLSearchParams(kept).toString();
  return query ? `${path}?${query}` : path;
}

function absolute(address: string | null | undefined, base: string): string | null {
  if (!address || !URL.canParse(address, base)) return null;
  const url = new URL(address, base);
  url.hash = "";
  return /^https?:$/.test(url.protocol) ? url.href : null;
}

function isoDate(value: string | null): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value ?? "")?.[1];
  if (!match) return null;
  const date = new Date(`${match}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(match) ? match : null;
}

// Only facts from the shared list are ever kept, so nothing about residents can slip in.
function cleanFacts(facts: FactValues | null): FactValues {
  return Object.fromEntries(
    Object.entries(facts ?? {}).filter(
      ([key, value]) =>
        FactKeySchema.safeParse(key).success &&
        (typeof value === "boolean" || Number.isFinite(value)),
    ),
  );
}

function allFees(fees: ReadRoom["fees"]): Fees {
  const result = { ...UNKNOWN_FEES };
  for (const key of FEE_KEYS) {
    const fee = FeeSchema.safeParse(fees?.[key]);
    if (fee.success) result[key] = fee.data;
  }
  return result;
}

const numberFact = (facts: FactValues, key: keyof FactValues): number | null => {
  const value = facts[key];
  return typeof value === "number" ? value : null;
};

function sizeOf(room: ReadRoom, facts: FactValues, kind: HomeKind): number | null {
  const stated = room.sizeSqm ?? numberFact(facts, "size_sqm");
  // For a flat the tatami count is only its largest room.
  if (stated !== null || kind !== "share_house" || room.tatami === null) return stated;
  return Number((room.tatami * SQM_PER_TATAMI).toFixed(2));
}

function roomTypeOf(room: ReadRoom, kind: HomeKind): RoomType {
  if (kind !== "share_house") return "unit";
  if (room.roomType) return room.roomType;
  const words = `${room.label ?? ""} ${room.layout ?? ""}`;
  if (/ドミトリ|\bdorm/i.test(words)) return "dorm";
  if (/相部屋|シェアルーム|セミプライベート|semi-?private|shared room|twin share/i.test(words)) {
    return "shared";
  }
  return "private";
}

function statusOf(room: ReadRoom, kind: HomeKind, source: SourceKind): RoomStatus {
  const opensOn = isoDate(room.availableFrom);
  if (room.status === "full") return "closed";
  if (room.status === "open" || opensOn) return "open";
  // A letting site takes a flat down once it is let, so an advert without a word is an offer.
  const isAdvert = kind !== "share_house" && source !== "owner";
  return room.status === null && isAdvert ? "open" : "unknown";
}

const wholeNumber = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;

function draftRoom(room: ReadRoom, key: string, own: boolean, page: PageRead, kind: HomeKind) {
  const facts = cleanFacts(room.facts);
  const draft: RoomDraft = {
    key,
    label: room.label?.trim().slice(0, 80) || null,
    roomType: roomTypeOf(room, kind),
    layout: room.layout,
    sizeSqm: sizeOf(room, facts, kind),
    floor: wholeNumber(room.floor ?? numberFact(facts, "floor")),
    rentYen: Math.round(room.rentYen),
    fees: allFees(room.fees),
    status: statusOf(room, kind, page.source.kind),
    availableFrom: isoDate(room.availableFrom),
    bedrooms: (room.bedroomsTatami ?? []).map((tatami) => ({ tatami, ownDoor: null })),
    facts,
    minMonths: wholeNumber(room.minMonths),
    termMonths: wholeNumber(room.termMonths),
    previewUrl: absolute(room.previewUrl, page.url),
    photos: (room.photos ?? []).flatMap(({ url, label }) => {
      const address = absolute(url, page.url);
      return address ? [{ url: address, label }] : [];
    }),
    planUrl: absolute(room.planUrl, page.url),
    advertiser: room.advertiser?.trim().slice(0, 120) || null,
    updatedOn: isoDate(room.updatedOn),
    own,
  };
  return draft;
}

function guessKind(page: PageRead): HomeKind {
  const stated = page.read.houses.length === 1 ? page.read.houses[0]!.homeKind : undefined;
  const known = stated ?? page.site?.kindOf?.(page.url);
  if (known) return known;
  if (page.read.rooms.length === 0) return "share_house";
  const flats = page.read.rooms.filter(({ layout }) =>
    /^\s*(?:[2-9]\s*[SLDK]|1\s*S?[LD]?D?K|1\s*R|ワンルーム|studio)/i.test(
      (layout ?? "").normalize("NFKC"),
    ),
  );
  return flats.length * 2 > page.read.rooms.length ? "apartment" : "share_house";
}

const distinct = (values: (string | null)[]): number =>
  new Set(values.filter((value) => value !== null)).size;

const isOneBuilding = (rooms: readonly ReadRoom[]): boolean =>
  distinct(rooms.map((room) => nameKey(room.buildingName ?? null))) <= 1 &&
  distinct(rooms.map((room) => addressBlock(room.address))) <= 1;

function describesRoom(room: ReadRoom): string {
  return [room.label, room.sizeSqm ?? room.tatami, room.layout, room.floor]
    .map((part) =>
      String(part ?? "")
        .normalize("NFKC")
        .replace(/\s+/g, ""),
    )
    .join("|");
}

// Its own page first, then its number. Rooms that look the same are counted: "4 like this".
function roomKeys(rooms: readonly ReadRoom[], page: PageRead): string[] {
  const count = (values: (string | null)[]) => {
    const seen = new Map<string, number>();
    for (const value of values) if (value) seen.set(value, (seen.get(value) ?? 0) + 1);
    return seen;
  };
  const housePages = new Set([pageKey(page.url), page.home ? pageKey(page.home.houseUrl) : ""]);
  const pages = rooms.map((room) => {
    const url = absolute(room.url, page.url);
    const key = url && pageKey(url);
    return key && !housePages.has(key) ? key : null;
  });
  const numbers = rooms.map((room) => roomNumberKey(room.label));
  const [pageCount, numberCount] = [count(pages), count(numbers)];
  const used = new Map<string, number>();
  return rooms.map((room, i) => {
    const own = pages[i];
    if (own && pageCount.get(own) === 1) return own;
    const number = numbers[i];
    if (number && numberCount.get(number) === 1) return `no:${number}`;
    const looks = describesRoom(room);
    const nth = (used.get(looks) ?? 0) + 1;
    used.set(looks, nth);
    return `like:${looks}#${nth}`;
  });
}

interface HouseParts {
  key: string;
  url: string;
  card: HouseCard | null;
  rooms: ReadRoom[];
  keys: string[];
  own: boolean;
  complete: boolean;
}

function draftHouse(parts: HouseParts, page: PageRead, kind: HomeKind): HouseDraft {
  const { card, rooms } = parts;
  const first = <T>(pick: (room: ReadRoom) => T | null | undefined): T | null => {
    for (const room of rooms) {
      const value = pick(room);
      if (value !== null && value !== undefined) return value;
    }
    return null;
  };
  const drafts = rooms.map((room, i) => draftRoom(room, parts.keys[i]!, parts.own, page, kind));
  const { source } = page;
  const advertiser = first((room) => room.advertiser);
  // Only a portal speaks for others, so there an operator nobody names stays unnamed.
  const itself = source.kind === "portal" ? null : source.name;
  const named = isOperator(source) ? source.name : (advertiser ?? itself);
  const facts = cleanFacts(card?.facts ?? null);
  return {
    key: parts.key,
    url: parts.url,
    name: (card?.name ?? first((room) => room.buildingName) ?? "").trim().slice(0, 120),
    operator: named?.trim().slice(0, 120) ?? "",
    homeType: kind,
    address:
      first((room) => room.address)
        ?.trim()
        .slice(0, 200) ?? null,
    stops: card?.stops.length ? card.stops : (first((room) => room.stops) ?? []),
    builtYear: wholeNumber(
      first((room) => room.builtYear ?? numberFact(room.facts ?? {}, "built_year")) ??
        numberFact(facts, "built_year"),
    ),
    facts,
    updatedOn: isoDate(first((room) => room.updatedOn)),
    own: parts.own,
    complete: parts.complete,
    rooms: drafts,
  };
}

const isFree = ({ status }: ReadRoom): boolean => status === "open" || status === "soon";

function showsEveryRoom({ rooms, rejected, statedFree }: ReadResult): boolean {
  if (rejected.length > 0) return false;
  if (statedFree !== null && rooms.filter(isFree).length !== statedFree) return false;
  // A page that reads as empty may only have changed its layout.
  return rooms.length > 0 || statedFree === 0;
}

function storedHome(page: PageRead, home: NonNullable<PageRead["home"]>): HouseParts {
  const { read } = page;
  const { roomKey } = home;
  return {
    key: home.houseKey,
    url: home.houseUrl,
    card: read.houses.length === 1 ? read.houses[0]! : null,
    rooms: roomKey === undefined ? read.rooms : read.rooms.slice(0, 1),
    keys: roomKey === undefined ? roomKeys(read.rooms, page) : [roomKey],
    own: true,
    complete: roomKey === undefined && showsEveryRoom(read),
  };
}

const sameAddress = (address: string | null, key: string): boolean =>
  address !== null && pageKey(address) === key;

// The house a page is about, or null when the page lists several.
function pageHouse(page: PageRead, kind: HomeKind): HouseParts | null {
  const { read, url } = page;
  const here = pageKey(url);
  const cards = read.houses.filter((card) => sameAddress(absolute(card.url, url), here));
  const only = read.houses.length === 1 && read.rooms.length > 0 ? read.houses[0]! : null;
  const card = cards[0] ?? only;
  const links = read.rooms.map((room) => absolute(room.url, url));
  const elsewhere = links.some((link) => link !== null && !sameAddress(link, here));
  const saysHome = card !== null || page.page === "home" || (!page.page && !elsewhere);
  if (!saysHome || !isOneBuilding(read.rooms)) return null;
  if (read.houses.length > 1 && !card) return null;
  // On a letting site each flat's own page is one advert, even when a building page lists them.
  if (isSingleAdvert(kind, page) && elsewhere) return null;
  if (read.rooms.length === 0 && !card) return null;
  const address = (card && absolute(card.url, url)) ?? url;
  return {
    key: pageKey(address),
    url: address,
    card,
    rooms: read.rooms,
    keys: roomKeys(read.rooms, page),
    own: true,
    complete: showsEveryRoom(read),
  };
}

// A flat's advert is its own house here; tieTwins gathers the building.
const isSingleAdvert = (kind: HomeKind, page: PageRead): boolean =>
  kind !== "share_house" && !isOperator(page.source);

function listedHomes(page: PageRead, kind: HomeKind): HouseParts[] {
  const { read, url } = page;
  const homes = new Map<string, HouseParts>();
  for (const card of read.houses) {
    const address = absolute(card.url, url);
    if (!address) continue;
    const key = pageKey(address);
    homes.set(key, { key, url: address, card, rooms: [], keys: [], own: false, complete: false });
  }
  for (const room of read.rooms) {
    const address = absolute(room.url, url);
    // Without its own address it could not be found again, nor linked to.
    if (!address || sameAddress(address, pageKey(url))) continue;
    const key = pageKey(address);
    const home: HouseParts = homes.get(key) ?? {
      key,
      url: address,
      card: null,
      rooms: [],
      keys: [],
      own: false,
      complete: false,
    };
    home.rooms.push(room);
    homes.set(key, home);
  }
  for (const home of homes.values()) {
    const isOne = home.rooms.length === 1 && isSingleAdvert(kind, page);
    const own = { houseKey: home.key, houseUrl: home.url };
    home.keys = isOne ? ["1"] : roomKeys(home.rooms, { ...page, home: own });
  }
  return [...homes.values()];
}

export function draftHomes(page: PageRead): HouseDraft[] {
  const kind = guessKind(page);
  if (page.home) return [draftHouse(storedHome(page, page.home), page, kind)];
  const one = pageHouse(page, kind);
  if (one) {
    if (isSingleAdvert(kind, page) && one.rooms.length === 1) one.keys = ["1"];
    return [draftHouse(one, page, kind)];
  }
  return listedHomes(page, kind).map((parts) => draftHouse(parts, page, kind));
}
