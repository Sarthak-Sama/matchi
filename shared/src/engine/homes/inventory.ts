import { FACTS, FACT_KEYS, type FactKey, type FactValues } from "../../contracts/facts.js";
import { FEE_KEYS, type RentTerm } from "../../contracts/fees.js";
import type {
  Bedroom,
  FeePrior,
  HomeKind,
  HouseRecord,
  RoomRecord,
  RoomStatus,
  RoomType,
  SourceRecord,
  StationAccess,
} from "../../contracts/homes.js";
import { feePriorTable, feeYen, type FeePriorTable } from "../../domain/stay-cost.js";
import type { HomeCatalog, HomeInventory } from "../types.js";

export interface CatalogInput {
  houses: readonly HouseRecord[];
  rooms: readonly RoomRecord[];
  sources: readonly SourceRecord[];
  feePriors: readonly FeePrior[];
  // Locality ids in the order the engine was given its areas.
  localityIds: readonly string[];
}

export const HOME_KINDS: readonly HomeKind[] = ["share_house", "apartment", "house"];
export const SHARE_HOUSE = HOME_KINDS.indexOf("share_house");
const ROOM_TYPES: readonly RoomType[] = ["private", "shared", "dorm", "unit"];
export const PRIVATE_ROOM = ROOM_TYPES.indexOf("private");
export const WHOLE_UNIT = ROOM_TYPES.indexOf("unit");
const STATUSES: readonly RoomStatus[] = ["closed", "open", "unknown"];
export const CLOSED = STATUSES.indexOf("closed");
export const STATUS_UNKNOWN = STATUSES.indexOf("unknown");
const CHECKS = [null, "open", "closed", "failed"] as const;
export const CHECKED_OPEN = CHECKS.indexOf("open");
export const CHECKED_CLOSED = CHECKS.indexOf("closed");

// Stated facts are kept as yes, no or not stated.
export const NOT_STATED = 0;
export const YES = 1;
export const NO = 2;
const YES_NO_FACTS = FACT_KEYS.filter((key) => FACTS[key].kind === "boolean");
export const YES_NO_COUNT = YES_NO_FACTS.length;
const FACT_COLUMN = new Map<FactKey, number>(YES_NO_FACTS.map((key, column) => [key, column]));
export const factColumn = (key: FactKey): number => FACT_COLUMN.get(key) ?? -1;

const HOUSE_NUMBERS = [
  "kind",
  "source",
  "locality",
  "walk",
  "yearBuilt",
  "yearRenovated",
  "residents",
  "showers",
  "facilities",
  "stylePhotos",
  "condition",
  "conditionSd",
  "minAge",
  "maxAge",
] as const;
const HOUSE_TIMES = ["expiresAt"] as const;
const ROOM_NUMBERS = [
  "status",
  "type",
  "rentYen",
  "sizeSqm",
  "floor",
  "bedrooms",
  "minMonths",
  "maxMonths",
  "termMonths",
  "ownBath",
  "ownToilet",
  "ownKitchen",
  "stylePhotos",
  "condition",
  "conditionSd",
  "minAge",
  "maxAge",
  "check",
  "baitRisk",
] as const;
const ROOM_TIMES = [
  "availableFrom",
  "firstSeenAt",
  "lastSeenAt",
  "checkedAt",
  "reportedGoneAt",
  "advertUpdatedAt",
] as const;

interface HouseInfo {
  houseId: string;
  nameJa: string;
  duplicateOf: string | null;
  operator: string;
  access: readonly StationAccess[];
  style: Float32Array | null;
  words: Float32Array | null;
}
interface RoomInfo {
  roomId: string;
  houseId: string;
  layout: string | null;
  advertiser: string | null;
  twinOf: string | null;
  rentTerms: readonly RentTerm[];
  bedrooms: readonly Bedroom[];
  style: Float32Array | null;
  words: Float32Array | null;
}

interface Table<N extends string, T extends string, Info> {
  count: number;
  // NaN is "not known" in every column.
  numbers: Record<N, Float32Array>;
  times: Record<T, Float64Array>;
  facts: Uint8Array;
  fees: Float32Array;
  info: Info[];
}
export type HouseTable = Table<
  (typeof HOUSE_NUMBERS)[number],
  (typeof HOUSE_TIMES)[number],
  HouseInfo
>;
export type RoomTable = Table<(typeof ROOM_NUMBERS)[number], (typeof ROOM_TIMES)[number], RoomInfo>;

export interface Catalog extends HomeCatalog {
  localityIds: readonly string[];
  sources: readonly SourceRecord[];
  feePriors: FeePriorTable;
  houses: HouseTable;
  rooms: RoomTable;
  // Rooms of house h: roomOrder[houseStart[h]] up to roomOrder[houseStart[h + 1]].
  houseStart: Int32Array;
  roomOrder: Int32Array;
}

const FEE_COUNT = FEE_KEYS.length;
const NO_ACCESS: readonly StationAccess[] = [];
const NO_TERMS: readonly RentTerm[] = [];
const NO_BEDROOMS: readonly Bedroom[] = [];

const columns = <K extends string, A>(keys: readonly K[], make: (key: K) => A): Record<K, A> =>
  Object.fromEntries(keys.map((key) => [key, make(key)])) as Record<K, A>;

function resized<N extends string, T extends string, Info>(
  names: { numbers: readonly N[]; times: readonly T[]; feeCount: number },
  from: Table<N, T, Info> | null,
  keep: readonly number[] | null,
  count: number,
): Table<N, T, Info> {
  const moved = <A extends Float32Array | Float64Array | Uint8Array>(
    source: A | undefined,
    target: A,
    width = 1,
  ): A => {
    if (!source) return target;
    if (keep === null) {
      target.set(source.subarray(0, Math.min(source.length, target.length)));
      return target;
    }
    keep.forEach((row, to) =>
      target.set(source.subarray(row * width, (row + 1) * width), to * width),
    );
    return target;
  };
  const { feeCount } = names;
  return {
    count,
    numbers: columns(names.numbers, (key) => moved(from?.numbers[key], new Float32Array(count))),
    times: columns(names.times, (key) => moved(from?.times[key], new Float64Array(count))),
    facts: moved(from?.facts, new Uint8Array(count * YES_NO_COUNT), YES_NO_COUNT),
    fees: moved(from?.fees, new Float32Array(count * feeCount), feeCount),
    info: from ? (keep === null ? from.info.slice() : keep.map((row) => from.info[row]!)) : [],
  };
}

const HOUSE_NAMES = { numbers: HOUSE_NUMBERS, times: HOUSE_TIMES, feeCount: 0 };
const ROOM_NAMES = { numbers: ROOM_NUMBERS, times: ROOM_TIMES, feeCount: FEE_COUNT };

const time = (iso: string | null): number => (iso === null ? NaN : Date.parse(iso));
const number = (value: number | null | undefined): number => value ?? NaN;
const flag = (value: boolean | null): number => (value === null ? NaN : Number(value));
const numeric = (value: boolean | number | undefined): number =>
  typeof value === "number" ? value : NaN;
const vector = (values: readonly number[] | null): Float32Array | null =>
  values === null ? null : Float32Array.from(values);

function write<K extends string>(
  target: Record<K, Float32Array | Float64Array>,
  row: number,
  values: Record<K, number>,
): void {
  for (const key in values) target[key][row] = values[key];
}

function writeFacts(target: Uint8Array, row: number, facts: FactValues): void {
  const start = row * YES_NO_COUNT;
  target.fill(NOT_STATED, start, start + YES_NO_COUNT);
  for (const key in facts) {
    const column = factColumn(key as FactKey);
    if (column >= 0) target[start + column] = facts[key as FactKey] === true ? YES : NO;
  }
}

function nearestWalk(house: HouseRecord): number {
  let walk = Infinity;
  for (const stop of house.access) walk = Math.min(walk, stop.walkMinutes);
  return Number.isFinite(walk) ? walk : numeric(house.facts.walk_minutes);
}

export function tidyLayout(layout: string | null): string | null {
  if (layout === null) return null;
  const tidy = layout.normalize("NFKC").toUpperCase().replace(/\s+/g, "");
  return tidy.includes("ワンルーム") ? "1R" : tidy;
}

function bedroomCount(room: RoomRecord, layout: string | null): number {
  if (room.roomType !== "unit") return 1;
  if (room.bedrooms.length > 0) return room.bedrooms.length;
  const digits = /^\d+/.exec(layout ?? "");
  return digits ? Number(digits[0]) : numeric(room.facts.bedrooms);
}

function writeHouse(
  table: HouseTable,
  row: number,
  house: HouseRecord,
  sourceIndex: ReadonlyMap<string, number>,
  localityIndex: ReadonlyMap<string, number>,
): void {
  write(table.numbers, row, {
    kind: HOME_KINDS.indexOf(house.homeType),
    source: sourceIndex.get(house.sourceId) ?? -1,
    locality: house.localityId === null ? -1 : (localityIndex.get(house.localityId) ?? -1),
    walk: nearestWalk(house),
    yearBuilt: house.yearBuilt ?? numeric(house.facts.built_year),
    yearRenovated: number(house.yearRenovated),
    residents: number(house.residents),
    showers: number(house.showers),
    facilities: house.facilities.length,
    stylePhotos: house.style === null ? 0 : house.stylePhotos,
    condition: number(house.condition),
    conditionSd: number(house.conditionSd),
    minAge: numeric(house.facts.min_age),
    maxAge: numeric(house.facts.max_age),
  });
  write(table.times, row, { expiresAt: time(house.expiresAt) });
  writeFacts(table.facts, row, house.facts);
  table.info[row] = {
    houseId: house.houseId,
    nameJa: house.nameJa,
    duplicateOf: house.duplicateOf,
    operator: house.operator,
    access: house.access.length > 0 ? house.access : NO_ACCESS,
    style: vector(house.style),
    words: vector(house.wordScores),
  };
}

function writeRoom(table: RoomTable, row: number, room: RoomRecord): void {
  const layout = tidyLayout(room.layout);
  write(table.numbers, row, {
    status: STATUSES.indexOf(room.status),
    type: ROOM_TYPES.indexOf(room.roomType),
    rentYen: number(room.rentYen),
    sizeSqm: room.sizeSqm ?? numeric(room.facts.size_sqm),
    floor: room.floor ?? numeric(room.facts.floor),
    bedrooms: bedroomCount(room, layout),
    minMonths: number(room.minMonths),
    maxMonths: number(room.maxMonths),
    termMonths: number(room.termMonths),
    ownBath: flag(room.ownBath),
    ownToilet: flag(room.ownToilet),
    ownKitchen: flag(room.ownKitchen),
    stylePhotos: room.style === null ? 0 : room.stylePhotos,
    condition: number(room.condition),
    conditionSd: number(room.conditionSd),
    minAge: numeric(room.facts.min_age),
    maxAge: numeric(room.facts.max_age),
    check: CHECKS.indexOf(room.checkResult),
    baitRisk: number(room.baitRisk),
  });
  write(table.times, row, {
    availableFrom: time(room.availableFrom),
    firstSeenAt: time(room.firstSeenAt),
    lastSeenAt: time(room.lastSeenAt),
    checkedAt: time(room.checkedAt),
    reportedGoneAt: time(room.reportedGoneAt),
    advertUpdatedAt: time(room.advertUpdatedOn),
  });
  writeFacts(table.facts, row, room.facts);
  if (room.furnished !== null) {
    table.facts[row * YES_NO_COUNT + factColumn("furnished")] = room.furnished ? YES : NO;
  }
  FEE_KEYS.forEach((fee, f) => {
    table.fees[row * FEE_COUNT + f] = feeYen(room.fees[fee]);
  });
  table.info[row] = {
    roomId: room.roomId,
    houseId: room.houseId,
    layout,
    advertiser: room.advertiser,
    twinOf: room.twinOf,
    rentTerms: room.rentTerms.length > 0 ? room.rentTerms : NO_TERMS,
    bedrooms: room.bedrooms.length > 0 ? room.bedrooms : NO_BEDROOMS,
    style: vector(room.style),
    words: vector(room.wordScores),
  };
}

const indexOf = (ids: readonly string[]): Map<string, number> =>
  new Map(ids.map((id, index) => [id, index]));

function roomsByHouse(roomHouse: Int32Array, houseCount: number) {
  const houseStart = new Int32Array(houseCount + 1);
  for (const house of roomHouse) houseStart[house + 1] = houseStart[house + 1]! + 1;
  for (let h = 0; h < houseCount; h++) houseStart[h + 1] = houseStart[h + 1]! + houseStart[h]!;
  const next = houseStart.slice();
  const roomOrder = new Int32Array(roomHouse.length);
  roomHouse.forEach((house, room) => {
    roomOrder[next[house]!] = room;
    next[house] = next[house]! + 1;
  });
  return { houseStart, roomOrder };
}

type Shared = Pick<Catalog, "localityIds" | "sources" | "feePriors">;

function assemble(shared: Shared, houses: HouseTable, rooms: RoomTable): Catalog {
  const houseIds = houses.info.map((house) => house.houseId);
  const roomIds = rooms.info.map((room) => room.roomId);
  const houseIndex = indexOf(houseIds);
  const roomHouse = Int32Array.from(rooms.info, (room) => houseIndex.get(room.houseId)!);
  return {
    ...shared,
    houses,
    rooms,
    houseIds,
    houseIndex,
    roomIds,
    roomIndex: indexOf(roomIds),
    roomHouse,
    ...roomsByHouse(roomHouse, houses.count),
  };
}

function mergeSources(
  current: readonly SourceRecord[],
  changed: readonly SourceRecord[],
): SourceRecord[] {
  const byId = new Map(current.map((source) => [source.sourceId, source]));
  for (const source of changed) byId.set(source.sourceId, source);
  return [...byId.values()];
}

// Row of each record: its own if the id is known, else the next free one.
function placed<R>(
  records: readonly R[],
  idOf: (record: R) => string,
  rowOf: ReadonlyMap<string, number>,
  count: number,
): { row: number; record: R }[] {
  const added = new Map<string, number>();
  return records.map((record) => {
    const id = idOf(record);
    let row = rowOf.get(id) ?? added.get(id);
    if (row === undefined) {
      row = count + added.size;
      added.set(id, row);
    }
    return { row, record };
  });
}

const sizeWith = (count: number, rows: readonly { row: number }[]): number =>
  rows.reduce((size, { row }) => Math.max(size, row + 1), count);

const EMPTY_HOUSES = resized<
  (typeof HOUSE_NUMBERS)[number],
  (typeof HOUSE_TIMES)[number],
  HouseInfo
>(HOUSE_NAMES, null, null, 0);
const EMPTY_ROOMS = resized<(typeof ROOM_NUMBERS)[number], (typeof ROOM_TIMES)[number], RoomInfo>(
  ROOM_NAMES,
  null,
  null,
  0,
);

export function buildCatalog(input: CatalogInput): HomeCatalog {
  const empty = assemble(
    {
      localityIds: input.localityIds,
      sources: [],
      feePriors: feePriorTable(input.feePriors),
    },
    EMPTY_HOUSES,
    EMPTY_ROOMS,
  );
  return patchCatalog(empty, input, []);
}

// The columns behind a catalog. Only buildCatalog and patchCatalog make one.
export const columnsOf = (catalog: HomeCatalog): Catalog => catalog as Catalog;

// A new catalog with the changed homes replaced or added. removedHouseIds leave, with their rooms.
// Houses that stay keep their order and new ones go last. A room that is not named keeps its row,
// so a room that disappears must be sent as closed.
export function patchCatalog(
  catalog: HomeCatalog,
  changed: Pick<CatalogInput, "houses" | "rooms" | "sources">,
  removedHouseIds: readonly string[],
): HomeCatalog {
  const base = without(columnsOf(catalog), new Set(removedHouseIds));
  const sources = mergeSources(base.sources, changed.sources);
  const newHouses = placed(changed.houses, (h) => h.houseId, base.houseIndex, base.houses.count);
  const known = new Set(changed.houses.map((house) => house.houseId));
  const newRooms = placed(
    changed.rooms.filter((room) => known.has(room.houseId) || base.houseIndex.has(room.houseId)),
    (room) => room.roomId,
    base.roomIndex,
    base.rooms.count,
  );
  if (newHouses.length === 0 && newRooms.length === 0) return withSources(base, sources);

  const houses = resized(
    HOUSE_NAMES,
    base.houses,
    null,
    sizeWith(base.houses.count, newHouses),
  ) as HouseTable;
  const rooms = resized(
    ROOM_NAMES,
    base.rooms,
    null,
    sizeWith(base.rooms.count, newRooms),
  ) as RoomTable;
  const sourceIndex = indexOf(sources.map((source) => source.sourceId));
  const localityIndex = indexOf(base.localityIds);
  for (const { row, record } of newHouses) {
    writeHouse(houses, row, record, sourceIndex, localityIndex);
  }
  for (const { row, record } of newRooms) writeRoom(rooms, row, record);
  return assemble({ ...base, sources }, houses, rooms);
}

const withSources = (catalog: Catalog, sources: SourceRecord[]): Catalog => ({
  ...catalog,
  sources,
});

function without(catalog: Catalog, removed: ReadonlySet<string>): Catalog {
  if (!catalog.houseIds.some((id) => removed.has(id))) return catalog;
  const kept = <Info>(info: readonly Info[], houseOf: (row: Info) => string): number[] =>
    info.flatMap((row, index) => (removed.has(houseOf(row)) ? [] : [index]));
  const houses = kept(catalog.houses.info, (house) => house.houseId);
  const rooms = kept(catalog.rooms.info, (room) => room.houseId);
  return assemble(
    catalog,
    resized(HOUSE_NAMES, catalog.houses, houses, houses.length) as HouseTable,
    resized(ROOM_NAMES, catalog.rooms, rooms, rooms.length) as RoomTable,
  );
}

export interface OpenInventory {
  catalog: Catalog;
  minutes: Readonly<Record<string, Float32Array>>;
}

function appended<N extends string, T extends string, Info>(
  names: { numbers: readonly N[]; times: readonly T[]; feeCount: number },
  first: Table<N, T, Info>,
  second: Table<N, T, Info>,
): Table<N, T, Info> {
  const start = first.count;
  const both = resized(names, first, null, start + second.count);
  for (const key of names.numbers) both.numbers[key].set(second.numbers[key], start);
  for (const key of names.times) both.times[key].set(second.times[key], start);
  both.facts.set(second.facts, start * YES_NO_COUNT);
  both.fees.set(second.fees, start * names.feeCount);
  both.info.push(...second.info);
  return both;
}

function joined(first: Catalog, second: Catalog): Catalog {
  const sources = mergeSources(first.sources, second.sources);
  const sourceIndex = indexOf(sources.map((source) => source.sourceId));
  const houses = appended(HOUSE_NAMES, first.houses, second.houses) as HouseTable;
  for (let h = 0; h < second.houses.count; h++) {
    const source = second.sources[second.houses.numbers.source[h]!];
    houses.numbers.source[first.houses.count + h] = source ? sourceIndex.get(source.sourceId)! : -1;
  }
  const rooms = appended(ROOM_NAMES, first.rooms, second.rooms) as RoomTable;
  return assemble({ ...first, sources }, houses, rooms);
}

const minutesOf = (row: Float32Array | undefined, count: number): Float32Array =>
  row?.length === count ? row : new Float32Array(count).fill(NaN);

// One catalog for the whole search. The usual single part is used as it is.
export function openInventory(inventory: HomeInventory): OpenInventory | null {
  const filled = inventory.parts.filter((part) => part.catalog.houseIds.length > 0);
  const [first, ...rest] = filled;
  if (!first) return null;
  let catalog = columnsOf(first.catalog);
  for (const part of rest) catalog = joined(catalog, columnsOf(part.catalog));
  if (rest.length === 0) return { catalog, minutes: first.minutes };
  const anchorIds = new Set(filled.flatMap((part) => Object.keys(part.minutes)));
  const minutes: Record<string, Float32Array> = {};
  for (const id of anchorIds) {
    const row = new Float32Array(catalog.houses.count);
    let start = 0;
    for (const part of filled) {
      const count = part.catalog.houseIds.length;
      row.set(minutesOf(part.minutes[id], count), start);
      start += count;
    }
    minutes[id] = row;
  }
  return { catalog, minutes };
}

export interface Buildings {
  // Building of each house, and the houses and rooms of each building.
  ofHouse: Int32Array;
  count: number;
  start: Int32Array;
  rooms: Int32Array;
  // Adverts for one room share a number.
  advertOf: Int32Array;
}

function leaderOf(parent: Int32Array, row: number): number {
  let leader = row;
  while (parent[leader] !== leader) leader = parent[leader]!;
  let next = row;
  while (parent[next] !== leader) {
    const up = parent[next]!;
    parent[next] = leader;
    next = up;
  }
  return leader;
}

// Rows that point at one id are one set, even when the row with that id is not here.
function tie(
  parent: Int32Array,
  targets: readonly (string | null)[],
  rowOf: ReadonlyMap<string, number>,
): void {
  const missing = new Map<string, number>();
  targets.forEach((target, row) => {
    if (target === null) return;
    const other = rowOf.get(target) ?? missing.get(target);
    if (other === undefined) missing.set(target, row);
    else parent[leaderOf(parent, row)] = leaderOf(parent, other);
  });
}

const identity = (count: number): Int32Array => Int32Array.from({ length: count }, (_, i) => i);

const buildingsCache = new WeakMap<Catalog, Buildings>();

export function buildingsOf(catalog: Catalog): Buildings {
  let buildings = buildingsCache.get(catalog);
  if (!buildings) {
    buildings = groupBuildings(catalog);
    buildingsCache.set(catalog, buildings);
  }
  return buildings;
}

function groupBuildings(catalog: Catalog): Buildings {
  const { houses, rooms, roomHouse } = catalog;
  const roomParent = identity(rooms.count);
  tie(
    roomParent,
    rooms.info.map((room) => room.twinOf),
    catalog.roomIndex,
  );
  const houseParent = identity(houses.count);
  tie(
    houseParent,
    houses.info.map((house) => house.duplicateOf),
    catalog.houseIndex,
  );
  const advertOf = new Int32Array(rooms.count);
  for (let r = 0; r < rooms.count; r++) {
    const leader = leaderOf(roomParent, r);
    advertOf[r] = leader;
    if (leader === r) continue;
    const from = leaderOf(houseParent, roomHouse[r]!);
    const to = leaderOf(houseParent, roomHouse[leader]!);
    // The house that nothing points away from leads, so its own page decides.
    if (from !== to) houseParent[from] = to;
  }

  const ofHouse = new Int32Array(houses.count);
  const numberOf = new Int32Array(houses.count).fill(-1);
  let count = 0;
  for (let h = 0; h < houses.count; h++) {
    const leader = leaderOf(houseParent, h);
    if (numberOf[leader]! < 0) numberOf[leader] = count++;
    ofHouse[h] = numberOf[leader]!;
  }
  const decides = decidingHouses(catalog, ofHouse, count);
  const isAnswered = answeredByOwner(catalog, advertOf);
  const counted = catalog.roomOrder.filter(
    (r) => decides[roomHouse[r]!] === 1 && isAnswered[r] === 0,
  );
  const start = new Int32Array(count + 1);
  for (const r of counted) {
    const b = ofHouse[roomHouse[r]!]! + 1;
    start[b] = start[b]! + 1;
  }
  for (let b = 0; b < count; b++) start[b + 1] = start[b + 1]! + start[b]!;
  const next = start.slice();
  const ordered = new Int32Array(counted.length);
  for (const r of counted) {
    const b = ofHouse[roomHouse[r]!]!;
    ordered[next[b]!] = r;
    next[b] = next[b]! + 1;
  }
  return { ofHouse, count, start, rooms: ordered, advertOf };
}

const isOwners = (catalog: Catalog, house: number): boolean =>
  catalog.sources[catalog.houses.numbers.source[house]!]?.kind === "owner";

// Someone else's adverts for a room that is on its owner's own page. Whether that room is free, and
// what it costs, is then the owner's to say.
function answeredByOwner(catalog: Catalog, advertOf: Int32Array): Uint8Array {
  const { roomHouse } = catalog;
  const onOwnersPage = new Uint8Array(advertOf.length);
  roomHouse.forEach((house, r) => {
    if (isOwners(catalog, house)) onOwnersPage[advertOf[r]!] = 1;
  });
  return Uint8Array.from(advertOf, (advert, r) =>
    onOwnersPage[advert] === 1 && !isOwners(catalog, roomHouse[r]!) ? 1 : 0,
  );
}

// One site speaks for a share house: its owner's page if we read it, else the listing the others
// point at. Counting a second site's rooms as well could offer one room to two friends.
function decidingHouses(catalog: Catalog, ofHouse: Int32Array, count: number): Uint8Array {
  const { houses } = catalog;
  const decides = new Uint8Array(houses.count).fill(1);
  const speaker = new Int32Array(count).fill(-1);
  const rank = (h: number): number => {
    const byOwner = isOwners(catalog, h) ? 2 : 0;
    return byOwner + (houses.info[h]!.duplicateOf === null ? 1 : 0);
  };
  for (let h = 0; h < houses.count; h++) {
    if (houses.numbers.kind[h] !== SHARE_HOUSE) continue;
    const b = ofHouse[h]!;
    const current = speaker[b]!;
    if (current < 0) {
      speaker[b] = h;
    } else if (rank(h) > rank(current)) {
      decides[current] = 0;
      speaker[b] = h;
    } else {
      decides[h] = 0;
    }
  }
  return decides;
}
