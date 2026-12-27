import { weightedMoments } from "../belief-summary.js";
import { saturate } from "../features.js";
import {
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  HOME_FEATURE_KEYS,
  HOME_OFFSET,
  LAMBDA_B_INDEX,
  SAVING_INDEX,
  type HomeFeatureKey,
} from "../types.js";
import { gateOf, isReportedGone, lastConfirmedAt, sourceOf } from "./gate.js";
import { SHARE_HOUSE, type Catalog } from "./inventory.js";
import { pGone } from "./noise.js";
import { DAY_MS, roomGroups, sharedBy, sqmPerPerson } from "./party.js";
import { oddYen, rentFits, type RentFit } from "./rent-fit.js";
import type { Screened, Search } from "./screen.js";
import { averageLikedShare, lookReader, type Look, type Taste } from "./taste.js";
import { fitOf, wishScore } from "./wishes.js";

const AREA_COUNT = FEATURE_KEYS.length;
export const WALK_FEATURE = FEATURE_KEYS.indexOf("station_walk");
const WALK_HALF = 10;
const homeParam = (key: HomeFeatureKey): number => HOME_OFFSET + HOME_FEATURE_KEYS.indexOf(key);
export const PARAM = {
  taste: homeParam("taste"),
  condition: homeParam("condition"),
  size: homeParam("room_size"),
  own: homeParam("own_facilities"),
  shared: homeParam("shared_space"),
  wishes: homeParam("wishes"),
} as const;

// A home that is gone, a door that isn't there, or a must that turns out unmet costs this much.
export const MISS_SHARE = 0.25;
// Between two near-equal homes the sooner one goes first.
const WAIT_SHARE = 0.005;
const WAIT_DAYS = 60;

const FREE_SQM = 5;
// Nine tenths of the full value at 40 m², the government's target size for one person in a city.
const SIZE_HALF = 35;
const TYPICAL_SQM = [8, 25, 60] as const;
const FACILITY_HALF = 5;
const CROWDED_SHOWER = 15;

// What a year says of the condition photos would show: fitted on the 60 real flats that have both,
// so reading a home's photos does not move it up or down by itself.
const CONDITION_NEW = 0.66;
const CONDITION_PER_YEAR = 0.0075;
const CONDITION_FLOOR = 0.34;
const CONDITION_YEAR_SD = 0.1;
const CONDITION_UNKNOWN = 0.5;
const CONDITION_UNKNOWN_SD = 0.15;
const RENOVATION_AGE = 5;

// Most rooms never fit, so the columns start short and grow.
const FEW_UNITS = 4096;

const UNIT_COLUMNS = [
  "savedYen",
  "overYen",
  "onceYen",
  "oddYen",
  "condition",
  "size",
  "own",
  "wishes",
  "missYen",
  "waitYen",
] as const;
type UnitColumn = (typeof UNIT_COLUMNS)[number];

// What one candidate offers: a room, a flat, or for friends a set of rooms in one house. Money is
// in the yen the budget was stated in.
export interface Units extends Record<UnitColumn, Float64Array> {
  count: number;
  // Units of building b: start[b] up to start[b + 1].
  start: Int32Array;
  // Its best room, as a position in the screened rooms.
  position: Int32Array;
  // Every room of the group, the best one first. Null for a single room or a flat.
  group: (readonly number[] | null)[];
  look: (Look | null)[];
  // Someone reported it gone: it goes last until a check passes.
  reported: Uint8Array;
}

export interface Scene {
  search: Search;
  screened: Screened;
  units: Units;
  taste: Taste | null;
  // The money line: what they would rather pay, else the budget, or the middle price of what fits when none was given.
  budgetYen: number;
  walk: Float64Array;
  shared: Float64Array;
  averageArea: Float64Array;
  fits: (RentFit | null)[];
  lookOf(room: number): Look | null;
}

export type UnitRow = Record<UnitColumn, number>;
type RoomRow = UnitRow & { sqmEach: number };

export const unitRow = (units: Units, unit: number): UnitRow =>
  Object.fromEntries(UNIT_COLUMNS.map((key) => [key, units[key][unit]!])) as UnitRow;

export function areaFeature(scene: Scene, house: number, feature: number): number {
  const locality = scene.search.catalog.houses.numbers.locality[house]!;
  return locality < 0
    ? scene.averageArea[feature]!
    : scene.search.ctx.sat[locality * AREA_COUNT + feature]!;
}

function averageAreaOf({ ctx }: Search): Float64Array {
  const average = new Float64Array(AREA_COUNT);
  ctx.areas.forEach((_, a) => {
    for (let j = 0; j < AREA_COUNT; j++) {
      average[j] = average[j]! + ctx.sat[a * AREA_COUNT + j]! / ctx.areas.length;
    }
  });
  return average;
}

// The building's own walk replaces its area's.
function walkOf(search: Search, averageArea: Float64Array): Float64Array {
  const { numbers, count } = search.catalog.houses;
  const half = WALK_HALF * (search.profile.enoughMultipliers.station_walk ?? 1);
  return Float64Array.from({ length: count }, (_, h) => {
    const minutes = numbers.walk[h]!;
    if (!Number.isNaN(minutes)) return saturate(minutes, half);
    const locality = numbers.locality[h]!;
    if (locality < 0) return averageArea[WALK_FEATURE]!;
    return search.ctx.sat[locality * AREA_COUNT + WALK_FEATURE]!;
  });
}

function sharedSpaceOf({ houses }: Catalog): Float64Array {
  const { kind, facilities, residents, showers } = houses.numbers;
  return Float64Array.from({ length: houses.count }, (_, h) => {
    if (kind[h] !== SHARE_HOUSE) return 0;
    const perShower = residents[h]! / showers[h]!;
    const showerShare = Number.isFinite(perShower)
      ? Math.max(0, 1 - perShower / CROWDED_SHOWER)
      : 0.5;
    return (saturate(facilities[h]!, FACILITY_HALF) + showerShare) / 2;
  });
}

// From photos where they were read, else from the building's age, with how unsure that leaves us.
export function conditionOf(search: Search, room: number, wantSd: boolean): number {
  const { rooms, houses, roomHouse } = search.catalog;
  const house = roomHouse[room]!;
  const ofRoom = rooms.numbers.condition[room]!;
  if (ofRoom >= 0) return wantSd ? rooms.numbers.conditionSd[room]! || 0 : ofRoom;
  const ofHouse = houses.numbers.condition[house]!;
  if (ofHouse >= 0) return wantSd ? houses.numbers.conditionSd[house]! || 0 : ofHouse;
  const built = houses.numbers.yearBuilt[house]!;
  const renovated = houses.numbers.yearRenovated[house]!;
  let age = NaN;
  if (built > 0) age = search.thisYear - built;
  if (renovated > 0) age = Math.min(age || Infinity, search.thisYear - renovated + RENOVATION_AGE);
  if (Number.isNaN(age)) return wantSd ? CONDITION_UNKNOWN_SD : CONDITION_UNKNOWN;
  if (wantSd) return CONDITION_YEAR_SD;
  return Math.max(CONDITION_FLOOR, CONDITION_NEW - CONDITION_PER_YEAR * Math.max(0, age));
}

function ownFacilities(catalog: Catalog, room: number, kind: number): number {
  const { ownBath, ownToilet, ownKitchen } = catalog.rooms.numbers;
  // Nothing stated: a flat has its own, a share house shares.
  const usual = kind === SHARE_HOUSE ? 0 : 1;
  const has = (value: number): number => (Number.isNaN(value) ? usual : value);
  return 0.5 * has(ownBath[room]!) + 0.3 * has(ownToilet[room]!) + 0.2 * has(ownKitchen[room]!);
}

const sizeValue = (sqmEach: number): number => saturate(Math.max(0, sqmEach - FREE_SQM), SIZE_HALF);

export function goneOdds(search: Search, room: number): number {
  if (isReportedGone(search.catalog, room)) return 1;
  const source = sourceOf(search.catalog, room);
  const days = (search.now - lastConfirmedAt(search.catalog, room)) / DAY_MS;
  return pGone(source?.stillFree ?? 0.5, source?.goneTauDays ?? 1, days);
}

// For each must no advert states: how likely it is not met.
export function unsaidMusts(search: Search, room: number): number[] {
  const house = search.catalog.roomHouse[room]!;
  const odds: number[] = [];
  for (const must of search.wishes.musts) {
    const fit = fitOf(must, house, room, search.thisYear);
    if (fit.met === null) odds.push(1 - fit.p);
  }
  return odds;
}

// A home's numbers at a given price per payer. `misses` is how many ways it is expected to fail.
export function rowFor(
  scene: Scene,
  room: number,
  monthlyYen: number,
  onceYen: number,
  oddEachYen: number,
  misses: number,
  waitDays: number,
): RoomRow {
  const { search, budgetYen } = scene;
  const { catalog, party, belief, wishes } = search;
  const house = catalog.roomHouse[room]!;
  const kind = catalog.houses.numbers.kind[house]!;
  const monthly = monthlyYen * party.unit;
  const { bedrooms } = catalog.rooms.info[room]!;
  const sqm = sqmPerPerson(party, kind, catalog.rooms.numbers.sizeSqm[room]!, bedrooms);
  const sqmEach = sqm > 0 ? sqm : TYPICAL_SQM[kind]! / party.people;
  return {
    savedYen: Math.max(0, budgetYen - monthly),
    overYen: Math.max(0, monthly - budgetYen),
    onceYen: onceYen * party.unit,
    oddYen: oddEachYen * party.unit,
    condition: conditionOf(search, room, false),
    sqmEach,
    size: sizeValue(sqmEach),
    own: ownFacilities(catalog, room, kind),
    wishes: wishes.wants.length > 0 ? wishScore(wishes, house, room, search.thisYear) : 0,
    missYen: MISS_SHARE * belief.scale * misses,
    waitYen: WAIT_SHARE * belief.scale * Math.min(1, waitDays / WAIT_DAYS),
  };
}

export function rowAt(scene: Scene, p: number): RoomRow {
  const { search, screened } = scene;
  const room = screened.rooms[p]!;
  let misses = goneOdds(search, room) + 1 - screened.doors[p]!;
  if (search.wishes.musts.length > 0) for (const odds of unsaidMusts(search, room)) misses += odds;
  const payers = sharedBy(search.party, kindAt(scene, p));
  return rowFor(
    scene,
    room,
    screened.monthlyYen[p]!,
    screened.onceYen[p]!,
    oddYen(search, screened, scene.fits, p) / payers,
    misses,
    (screened.opensAt[p]! - search.now) / DAY_MS,
  );
}

// A group is worth the average of what its people get, with two exceptions: everyone counts the
// smallest room, and the group loses the home if its least certain room falls through.
function together(rows: readonly RoomRow[]): UnitRow {
  const average = (key: keyof UnitRow): number =>
    rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  const sqmEach = Math.min(...rows.map((row) => row.sqmEach));
  return {
    savedYen: average("savedYen"),
    overYen: average("overYen"),
    onceYen: average("onceYen"),
    oddYen: average("oddYen"),
    condition: average("condition"),
    size: sizeValue(sqmEach),
    own: average("own"),
    wishes: average("wishes"),
    missYen: Math.max(...rows.map((row) => row.missYen)),
    waitYen: Math.max(...rows.map((row) => row.waitYen)),
  };
}

const roomWorth = (row: UnitRow, theta: ArrayLike<number>, liked: number): number =>
  theta[SAVING_INDEX]! * row.savedYen -
  theta[LAMBDA_B_INDEX]! * row.overYen -
  row.onceYen +
  theta[DISCOUNT_INDEX]! * row.oddYen +
  theta[PARAM.taste]! * liked +
  theta[PARAM.condition]! * row.condition +
  theta[PARAM.size]! * row.size +
  theta[PARAM.own]! * row.own +
  theta[PARAM.wishes]! * row.wishes -
  row.missYen -
  row.waitYen;

function middlePrice(search: Search, screened: Screened): number {
  const prices = screened.monthlyYen.filter((_, p) => screened.failed[p] === 0).sort();
  const middle = prices[(prices.length - 1) >> 1] ?? 0;
  return middle > 0 ? middle * search.party.unit : search.belief.scale;
}

export function buildScene(search: Search, screened: Screened, taste: Taste | null): Scene {
  const { catalog, space, buildings } = search;
  const averageArea = averageAreaOf(search);
  const lookOf = space ? lookReader(catalog, space) : null;
  const scene: Scene = {
    search,
    screened,
    units: emptyUnits(buildings.count, Math.min(FEW_UNITS, screened.rooms.length)),
    taste,
    budgetYen:
      search.profile.budget?.rather ??
      search.profile.budget?.value ??
      middlePrice(search, screened),
    walk: walkOf(search, averageArea),
    shared: sharedSpaceOf(catalog),
    averageArea,
    fits: rentFits(search, screened),
    lookOf: (room) => lookOf?.(room) ?? null,
  };
  fillUnits(scene);
  return scene;
}

function emptyUnits(buildings: number, capacity: number): Units {
  const columns = Object.fromEntries(
    UNIT_COLUMNS.map((key) => [key, new Float64Array(capacity)]),
  ) as Record<UnitColumn, Float64Array>;
  return {
    ...columns,
    count: 0,
    start: new Int32Array(buildings + 1),
    position: new Int32Array(capacity),
    group: [],
    look: [],
    reported: new Uint8Array(capacity),
  };
}

function addUnit(
  scene: Scene,
  position: number,
  group: readonly number[] | null,
  row: UnitRow,
): void {
  const { units, search, screened } = scene;
  if (units.count === units.position.length) widen(units);
  const at = units.count++;
  for (const key of UNIT_COLUMNS) units[key][at] = row[key];
  units.position[at] = position;
  units.group.push(group);
  units.look.push(scene.lookOf(screened.rooms[position]!));
  const isGone = (p: number): boolean => isReportedGone(search.catalog, screened.rooms[p]!);
  units.reported[at] = Number((group ?? [position]).some(isGone));
}

function widen(units: Units): void {
  const size = Math.max(16, units.position.length * 2);
  const wider = <A extends Float64Array | Int32Array | Uint8Array>(from: A, to: A): A => {
    to.set(from);
    return to;
  };
  for (const key of UNIT_COLUMNS) units[key] = wider(units[key], new Float64Array(size));
  units.position = wider(units.position, new Int32Array(size));
  units.reported = wider(units.reported, new Uint8Array(size));
}

function fillUnits(scene: Scene): void {
  const { search, units } = scene;
  const { party, buildings } = search;
  const mean = party.ownDoors ? weightedMoments(search.belief).mean : null;
  for (let b = 0; b < buildings.count; b++) {
    const passing = passingRooms(scene, b);
    if (mean && passing.length > 0 && kindAt(scene, passing[0]!) === SHARE_HOUSE) {
      if (passing.length >= party.people) addGroups(scene, passing, mean);
    } else {
      for (const p of passing) addUnit(scene, p, null, rowAt(scene, p));
    }
    units.start[b + 1] = units.count;
  }
}

function kindAt({ search, screened }: Scene, p: number): number {
  const { catalog } = search;
  return catalog.houses.numbers.kind[catalog.roomHouse[screened.rooms[p]!]!]!;
}

// The rooms of a building that fit, one advert for each: an advert that can be a pick first, then
// the cheapest for this stay.
export function passingRooms(
  { search, screened }: Pick<Scene, "search" | "screened">,
  building: number,
): number[] {
  const { advertOf } = search.buildings;
  const passing: number[] = [];
  for (let p = screened.start[building]!; p < screened.start[building + 1]!; p++) {
    if (screened.failed[p] !== 0) continue;
    const advert = advertOf[screened.rooms[p]!];
    const rival = passing.findIndex((other) => advertOf[screened.rooms[other]!] === advert);
    if (rival < 0) passing.push(p);
    else if (isBetterAdvert(search, screened, p, passing[rival]!)) passing[rival] = p;
  }
  return passing;
}

function isBetterAdvert(search: Search, screened: Screened, p: number, rival: number): boolean {
  const canBePicked = (at: number): boolean =>
    gateOf(search.catalog, screened.rooms[at]!, search.now) === null;
  const overStay = (at: number): number => screened.monthlyYen[at]! + screened.onceYen[at]!;
  const mine = canBePicked(p);
  if (mine !== canBePicked(rival)) return mine;
  return overStay(p) < overStay(rival);
}

function addGroups(scene: Scene, positions: readonly number[], mean: Float64Array): void {
  const { search, screened, taste } = scene;
  const rows = new Map(positions.map((p) => [p, rowAt(scene, p)]));
  const worth = new Map(
    positions.map((p) => {
      const look = scene.lookOf(screened.rooms[p]!);
      const liked = taste && look ? averageLikedShare(taste, look) : 0.5;
      return [p, roomWorth(rows.get(p)!, mean, liked)];
    }),
  );
  const groups = roomGroups(
    positions,
    search.party.people,
    search.party.maxGapMs,
    (p) => worth.get(p)!,
    (p) => screened.opensAt[p]!,
  );
  for (const group of groups) {
    addUnit(scene, group[0]!, group, together(group.map((p) => rows.get(p)!)));
  }
}
