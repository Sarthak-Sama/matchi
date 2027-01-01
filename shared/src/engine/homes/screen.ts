import type { FactKey } from "../../contracts/facts.js";
import type { HomeKind } from "../../contracts/homes.js";
import { FEE_KEYS } from "../../contracts/fees.js";
import {
  assumedStayMonths,
  FEE_COUNT,
  emptyStayPrice,
  emptyUnknownCost,
  feePriorsFor,
  pFeeWithin,
  pFeesWithin,
  priceStay,
  unknownCost,
  type StayPrice,
  type StayTerms,
  type UnknownCost,
} from "../../domain/stay-cost.js";
import { areasNamed } from "../../domain/area-names.js";
import { isTooSmallFor, meetsLayout } from "../../domain/layout.js";
import { quantile } from "../../domain/stats.js";
import { monthlyHours } from "../area-terms.js";
import { FIRM_LIMIT_CONFIDENCE, anchorCaps, travelNoiseSd } from "../firm-limits.js";
import type {
  AreaContext,
  Belief,
  HomeExclusion,
  HomeInventory,
  LoggedEvidence,
  Profile,
  TasteSpace,
  HomeCatalog,
} from "../types.js";
import {
  CHECKED_CLOSED,
  CLOSED,
  HOME_KINDS,
  NO,
  NOT_STATED,
  PRIVATE_ROOM,
  SHARE_HOUSE,
  WHOLE_UNIT,
  YES,
  buildingsOf,
  factColumn,
  openInventory,
  type Buildings,
  type Catalog,
  type OpenInventory,
} from "./inventory.js";
import { normalCdf, pAmountWithin } from "./noise.js";
import { DAY_MS, doorOdds, readParty, sharedBy, type Party } from "./party.js";
import { factReader, fitOf, readWishes, type Wishes } from "./wishes.js";

const MOVE_IN_WINDOW_DAYS = 60;
const UNKNOWN_COMMUTE_QUANTILE = 0.75;
const ROUNDING_YEN = 1;

// Checked in this order; the first one a home fails is the reason given for leaving it out.
export const REASONS = [
  "closed",
  // Before the rest, so that every other count is within the kind of home they asked for.
  "home_type",
  "no_price",
  "place",
  "not_enough_rooms",
  "walk_through",
  "layout",
  "too_small",
  "house_rule",
  "must",
  "commute_cap",
  "move_in_date",
  "stay_length",
  "deposit",
  "key_money",
  "budget",
  "move_in_budget",
] as const satisfies readonly HomeExclusion[];
type Bits = Record<HomeExclusion, number>;
export const BIT = Object.fromEntries(REASONS.map((reason, i) => [reason, 1 << i])) as Bits;
export const MONEY_BITS = BIT.deposit | BIT.key_money | BIT.budget | BIT.move_in_budget;

// Everything one home search is asked with.
export interface HomeSearchInput {
  inventory: HomeInventory;
  belief: Belief;
  ctx: AreaContext;
  profile: Profile;
  seed: number;
  space: TasteSpace | null;
  log: readonly LoggedEvidence[];
  conflict: { itemId: string; conflictsWith: string } | null;
  questionsAsked: number;
}

export interface Search extends HomeSearchInput {
  catalog: Catalog;
  minutes: OpenInventory["minutes"];
  buildings: Buildings;
  now: number;
  thisYear: number;
  party: Party;
  wishes: Wishes;
  months: number;
  monthsAssumed: boolean;
  moveInBy: number;
  travel: Travel;
}

export interface Travel {
  // Hours a month per commuter, and the hours beyond each person's cap.
  hours: Float64Array;
  overCap: Float64Array;
  // Minutes used for ranking, by anchor. Where a home's own time is unknown this is a stand-in.
  used: Float64Array[];
}

function dayAfter(iso: string | undefined, now: number): number {
  if (iso === undefined) return now + MOVE_IN_WINDOW_DAYS * DAY_MS;
  return Math.max(now, Date.parse(iso) + DAY_MS - 1);
}

export function openSearch(input: HomeSearchInput): Search | null {
  const open = openInventory(input.inventory);
  if (!open) return null;
  const { profile, inventory } = input;
  const party = readParty(profile);
  return {
    ...input,
    ...open,
    buildings: buildingsOf(open.catalog),
    now: inventory.now,
    thisYear: new Date(inventory.now).getUTCFullYear(),
    party,
    wishes: readWishes(open.catalog, profile.home?.wishes ?? []),
    months: profile.home?.stayMonths ?? assumedStayMonths(profile.home?.types ?? []),
    monthsAssumed: profile.home?.stayMonths === undefined,
    moveInBy: dayAfter(profile.home?.moveInBy, inventory.now),
    travel: travelOf(open, profile, input.ctx, party),
  };
}

function travelOf(open: OpenInventory, profile: Profile, ctx: AreaContext, party: Party): Travel {
  const { count, numbers } = open.catalog.houses;
  const hours = new Float64Array(count);
  const overCap = new Float64Array(count);
  const caps = anchorCaps(profile);
  const used = profile.anchors.map((anchor, m) => {
    const own = open.minutes[anchor.id];
    const row = new Float64Array(count).fill(NaN);
    for (let h = 0; h < count; h++) {
      const stated = own?.[h] ?? NaN;
      row[h] = stated >= 0 ? stated : (ctx.minutes[m]?.[numbers.locality[h]!] ?? NaN);
    }
    const known = Array.from(row).filter(Number.isFinite);
    const isStandInUsed = known.length > 0 && known.length < count;
    const standIn = isStandInUsed ? quantile(known, UNKNOWN_COMMUTE_QUANTILE) : 0;
    const cap = caps[m];
    const capHours = cap ? monthlyHours(cap.value, anchor.tripsPerWeek) : Infinity;
    for (let h = 0; h < count; h++) {
      if (!Number.isFinite(row[h]!)) row[h] = standIn;
      const anchorHours = monthlyHours(row[h]!, anchor.tripsPerWeek);
      hours[h] = hours[h]! + anchorHours / party.commuters;
      overCap[h] = overCap[h]! + Math.max(0, anchorHours - capHours) / party.commuters;
    }
    return row;
  });
  return { hours, overCap, used };
}

export const minutesSd = (search: Search, house: number, minutes: number): number =>
  travelNoiseSd(search.ctx, search.catalog.houses.numbers.locality[house]!, minutes);

const known = (value: number): number | null => (Number.isNaN(value) ? null : value);

// Reused for every room: a hundred thousand of them pass through here.
export interface Pricer {
  terms: StayTerms;
  price: StayPrice;
  extra: UnknownCost;
}

export const newPricer = (search: Search): Pricer => ({
  terms: {
    rentYen: 0,
    rentTerms: [],
    months: search.months,
    minMonths: null,
    termMonths: null,
    homeType: "apartment",
    furnished: null,
    people: search.party.people,
    sharedBy: 1,
  },
  price: emptyStayPrice(),
  extra: emptyUnknownCost(),
});

export function stayTermsOf(search: Search, room: number, terms: StayTerms): StayTerms {
  const { catalog, party } = search;
  const { numbers, info, facts } = catalog.rooms;
  const house = catalog.roomHouse[room]!;
  const kind = catalog.houses.numbers.kind[house]!;
  const column = factColumn("furnished");
  const width = facts.length / catalog.rooms.count;
  const furnished = facts[room * width + column]! || catalog.houses.facts[house * width + column]!;
  terms.rentYen = numbers.rentYen[room]!;
  terms.rentTerms = info[room]!.rentTerms;
  terms.minMonths = known(numbers.minMonths[room]!);
  terms.termMonths = known(numbers.termMonths[room]!);
  terms.homeType = HOME_KINDS[kind]!;
  terms.furnished = furnished === NOT_STATED ? null : furnished === YES;
  terms.sharedBy = sharedBy(party, kind);
  return terms;
}

// What an unstated fee usually is there: on that site if it has shown us, else for homes of the kind.
function priorsFor({ catalog }: Search, room: number, homeType: HomeKind): Float64Array {
  const site = catalog.sources[catalog.houses.numbers.source[catalog.roomHouse[room]!]!];
  return feePriorsFor(catalog.feePriors, homeType, site?.sourceId);
}

export function priceRoom(search: Search, room: number, pricer: Pricer): void {
  const { catalog } = search;
  const terms = stayTermsOf(search, room, pricer.terms);
  const offset = room * FEE_COUNT;
  priceStay(catalog.rooms.fees, offset, terms, pricer.price);
  unknownCost(
    catalog.rooms.fees,
    offset,
    terms,
    pricer.price,
    priorsFor(search, room, terms.homeType),
    pricer.extra,
  );
}

export interface Screened {
  // The rooms anyone could take, building by building; the arrays below run beside it.
  rooms: Int32Array;
  // Rooms of building b: positions start[b] up to start[b + 1].
  start: Int32Array;
  failed: Int32Array;
  // One bit per must, and those that fail only because the advert is silent.
  failedMusts: Int32Array;
  silentMusts: Int32Array;
  // Per payer.
  monthlyYen: Float64Array;
  cashYen: Float64Array;
  // One-off costs over the stay plus what the unstated fees are expected to add.
  onceYen: Float64Array;
  unknownMeanYen: Float64Array;
  unknownSdYen: Float64Array;
  opensAt: Float64Array;
  doors: Float32Array;
}

export const isGone = (catalog: Catalog, room: number, now: number): boolean => {
  const { numbers, times } = catalog.rooms;
  if (numbers.status[room] === CLOSED) return true;
  if (catalog.houses.times.expiresAt[catalog.roomHouse[room]!]! <= now) return true;
  return (
    numbers.check[room] === CHECKED_CLOSED && !(times.checkedAt[room]! < times.lastSeenAt[room]!)
  );
};

// Also for a room the catalog never had.
export function isRoomGone(catalog: HomeCatalog, roomId: string, now: number): boolean {
  const room = catalog.roomIndex.get(roomId);
  return room === undefined || isGone(catalog as Catalog, room, now);
}

const WALK_IN_AREA = 15;

// The walk to a station that still counts as being there. Areas are named without one.
export function walkToPlace({ home }: Profile): number {
  const walks = (home?.places ?? []).map((place) => place.maxWalk);
  return walks.length > 0 ? Math.max(...walks) : WALK_IN_AREA;
}

function placeTest(search: Search): (house: number) => boolean {
  const { profile, ctx, catalog, inventory } = search;
  const areas = wantedLocalities(ctx, profile.home?.areas ?? []);
  const walks = new Map<string, number>();
  const places = profile.home?.places ?? [];
  if (places.length > 0 && !inventory.placeStations) {
    throw new Error("The inventory must say which stations the wanted places are");
  }
  for (const place of places) {
    for (const station of inventory.placeStations?.[place.name] ?? []) {
      walks.set(station, Math.max(place.maxWalk, walks.get(station) ?? 0));
    }
  }
  if (areas === null && walks.size === 0) return () => true;
  for (const station of inventory.nearby ?? []) {
    walks.set(station, Math.max(walkToPlace(profile), walks.get(station) ?? 0));
  }
  const { info, numbers } = catalog.houses;
  return (house) =>
    areas?.[numbers.locality[house]!] === 1 ||
    info[house]!.access.some((stop) => stop.walkMinutes <= (walks.get(stop.stationGroupId) ?? -1));
}

function wantedLocalities(ctx: AreaContext, names: readonly string[]): Uint8Array | null {
  const isWanted = areasNamed(names);
  const mask = Uint8Array.from(ctx.areas, (area) => Number(isWanted(area)));
  return mask.includes(1) ? mask : null;
}

function screenHouses(search: Search): Int32Array {
  const { catalog, profile } = search;
  const { count, numbers } = catalog.houses;
  const types = new Set((profile.home?.types ?? []).map((type) => HOME_KINDS.indexOf(type)));
  const inPlace = placeTest(search);
  const caps = anchorCaps(profile);
  const failed = new Int32Array(count);
  for (let h = 0; h < count; h++) {
    if (types.size > 0 && !types.has(numbers.kind[h]!)) failed[h] = failed[h]! | BIT.home_type;
    if (!inPlace(h)) failed[h] = failed[h]! | BIT.place;
    if (!withinCaps(search, caps, h)) failed[h] = failed[h]! | BIT.commute_cap;
  }
  return failed;
}

// Tested on the minutes the page shows, without a margin: someone who said 40 must see the home at
// 39. One whose own travel time is unknown is never dropped for it.
function withinCaps(search: Search, caps: ReturnType<typeof anchorCaps>, house: number): boolean {
  return caps.every((cap, m) => {
    if (!cap?.firm) return true;
    const own = search.minutes[search.profile.anchors[m]!.id]?.[house] ?? NaN;
    return !(own >= 0) || own <= cap.value;
  });
}

interface Rules {
  friends: ReturnType<typeof factReader>;
  two: ReturnType<typeof factReader>;
  couples: ReturnType<typeof factReader>;
}

const rulesOf = (catalog: Catalog): Rules => ({
  friends: factReader(catalog, "friends_may_share"),
  two: factReader(catalog, "two_people_ok"),
  couples: factReader(catalog, "couples_ok"),
});

function accepted(party: Party, rules: Rules, kind: number, house: number, room: number): boolean {
  if (party.people === 1) return true;
  const friends = rules.friends(house, room);
  const two = rules.two(house, room);
  const couples = rules.couples(house, room);
  if (party.ownDoors) {
    if (friends !== NOT_STATED) return friends === YES;
    // In a share house each friend has a room and a contract of their own.
    return kind === SHARE_HOUSE || two !== NO;
  }
  if (two === NO || couples === NO) return false;
  return kind !== SHARE_HOUSE || two === YES || couples === YES;
}

function roomFailure(search: Search, kind: number, room: number, odds: number): number {
  const { party, catalog } = search;
  const { type, bedrooms, sizeSqm } = catalog.rooms.numbers;
  if (kind === SHARE_HOUSE) {
    const own = type[room] === PRIVATE_ROOM || type[room] === WHOLE_UNIT;
    const enough = party.ownDoors || (party.people <= 2 && party.bedrooms === 1);
    return (own || party.sharedRoomOk) && enough ? 0 : BIT.not_enough_rooms;
  }
  const isEnough = bedrooms[room]! >= party.bedrooms || party.bedrooms === 1;
  if (!isEnough) return BIT.not_enough_rooms;
  const { layouts } = search.profile.home ?? {};
  // An advert silent about its layout still gives itself away by its size.
  const fits = layouts && meetsLayout(catalog.rooms.info[room]!.layout, layouts);
  const isOther = fits === null ? isTooSmallFor(sizeSqm[room]!, layouts!) : fits === false;
  return (isOther ? BIT.layout : 0) | (odds === 0 ? BIT.walk_through : 0);
}

// Per-payer limits, in yen of one payer.
export interface Limits {
  budget: number | null;
  cash: number | null;
  deposit: number | null;
  keyMoney: number | null;
}

export const payerYen = (search: Search, statedYen: number): number =>
  statedYen / search.party.unit;

export function limitsOf(search: Search): Limits {
  const { budget, home } = search.profile;
  const firm = (limit: { value: number; firm: boolean } | undefined): number | null =>
    limit?.firm ? payerYen(search, limit.value) : null;
  // "No deposit" is a limit however it was said.
  const fee = (limit: { value: number; firm: boolean } | undefined): number | null =>
    limit?.value === 0 ? 0 : firm(limit);
  return {
    budget: firm(budget),
    cash: firm(home?.moveInBudget),
    deposit: fee(home?.maxDeposit),
    keyMoney: fee(home?.maxKeyMoney),
  };
}

function feeFails(
  search: Search,
  room: number,
  fee: "deposit" | "key_money",
  limit: number,
  pricer: Pricer,
): boolean {
  const { catalog } = search;
  const { terms, price } = pricer;
  const stated = catalog.rooms.fees[room * FEE_COUNT + FEE_KEYS.indexOf(fee)]!;
  const total = limit * terms.sharedBy;
  if (stated >= 0) return stated > total + ROUNDING_YEN;
  // Not stated is not zero.
  if (limit === 0) return true;
  const table = priorsFor(search, room, terms.homeType);
  return pFeeWithin(table, fee, price.rentYen, total, normalCdf) < FIRM_LIMIT_CONFIDENCE;
}

// How likely the monthly fees nobody has stated still fit. A share house bills utilities with the
// rent; in a flat they are paid to someone else and are no part of what the landlord asks.
function pMonthlyWithin(
  search: Search,
  room: number,
  left: number,
  { terms, price }: Pricer,
): number {
  const table = priorsFor(search, room, terms.homeType);
  const isCommonMissing = Number.isNaN(price.commonYen);
  const isUtilityMissing = terms.homeType === "share_house" && Number.isNaN(price.utilitiesYen);
  if (isCommonMissing && isUtilityMissing) {
    return pFeesWithin(table, ["common", "utilities"], price.rentYen, left, normalCdf);
  }
  if (isCommonMissing) return pFeeWithin(table, "common", price.rentYen, left, normalCdf);
  if (isUtilityMissing) return pFeeWithin(table, "utilities", price.rentYen, left, normalCdf);
  return left >= 0 ? 1 : 0;
}

export function moneyFailure(search: Search, room: number, limits: Limits, pricer: Pricer): number {
  const { terms, price, extra } = pricer;
  let failed = 0;
  if (limits.budget !== null) {
    const left = limits.budget * terms.sharedBy - price.monthlyYen + ROUNDING_YEN;
    if (pMonthlyWithin(search, room, left, pricer) < FIRM_LIMIT_CONFIDENCE) failed |= BIT.budget;
  }
  if (limits.cash !== null) {
    const left = limits.cash * terms.sharedBy - price.cashYen + ROUNDING_YEN;
    if (pAmountWithin(extra.cashMeanYen, extra.cashVariance, left) < FIRM_LIMIT_CONFIDENCE) {
      failed |= BIT.move_in_budget;
    }
  }
  if (limits.deposit !== null && feeFails(search, room, "deposit", limits.deposit, pricer)) {
    failed |= BIT.deposit;
  }
  if (limits.keyMoney !== null && feeFails(search, room, "key_money", limits.keyMoney, pricer)) {
    failed |= BIT.key_money;
  }
  return failed;
}

// Tests every open room against everything that was asked, once, and keeps every reason it fails:
// "why isn't X here?" and "what if I gave up Y?" are then a lookup.
export function screen(search: Search): Screened {
  const { catalog, buildings, party, wishes, now } = search;
  const { roomHouse } = catalog;
  const { numbers, times, info } = catalog.rooms;
  const open = buildings.rooms.filter((room) => !isGone(catalog, room, now));
  const count = open.length;
  const out: Screened = {
    rooms: open,
    start: new Int32Array(buildings.count + 1),
    failed: new Int32Array(count),
    failedMusts: new Int32Array(count),
    silentMusts: new Int32Array(count),
    monthlyYen: new Float64Array(count),
    cashYen: new Float64Array(count),
    onceYen: new Float64Array(count),
    unknownMeanYen: new Float64Array(count),
    unknownSdYen: new Float64Array(count),
    opensAt: new Float64Array(count),
    doors: new Float32Array(count).fill(1),
  };
  const houseFailed = screenHouses(search);
  const limits = limitsOf(search);
  const pricer = newPricer(search);
  const rules = rulesOf(catalog);
  for (let p = 0; p < count; p++) {
    const room = open[p]!;
    const house = roomHouse[room]!;
    const kind = catalog.houses.numbers.kind[house]!;
    const building = buildings.ofHouse[house]! + 1;
    out.start[building] = out.start[building]! + 1;
    const from = times.availableFrom[room]!;
    out.opensAt[p] = from > now ? from : now;
    let failed = houseFailed[house]!;
    if (out.opensAt[p]! > search.moveInBy) failed |= BIT.move_in_date;
    if (numbers.maxMonths[room]! < search.months) failed |= BIT.stay_length;
    if (party.ownDoors && kind !== SHARE_HOUSE) {
      const age = search.thisYear - catalog.houses.numbers.yearBuilt[house]!;
      const { bedrooms, layout } = info[room]!;
      out.doors[p] = doorOdds(party.people, bedrooms, numbers.bedrooms[room]!, layout, age);
    }
    failed |= roomFailure(search, kind, room, out.doors[p]!);
    if (!accepted(party, rules, kind, house, room)) failed |= BIT.house_rule;
    for (const barred of wishes.barred) {
      if (barred.read(house, room) === YES) failed |= BIT.house_rule;
    }
    if (wishes.musts.length > 0) {
      const musts = failedMusts(search, house, room);
      out.failedMusts[p] = musts.failed;
      out.silentMusts[p] = musts.silent;
      failed |= musts.bits;
    }
    if (numbers.rentYen[room]! > 0) {
      priceRoom(search, room, pricer);
      const { price, extra, terms } = pricer;
      out.monthlyYen[p] = price.monthlyYen / terms.sharedBy;
      out.cashYen[p] = price.cashYen / terms.sharedBy;
      out.onceYen[p] = (price.sunkYen / search.months + extra.monthlyMeanYen) / terms.sharedBy;
      out.unknownMeanYen[p] = extra.monthlyMeanYen / terms.sharedBy;
      out.unknownSdYen[p] = Math.sqrt(extra.monthlyVariance) / terms.sharedBy;
      failed |= moneyFailure(search, room, limits, pricer);
    } else {
      failed |= BIT.no_price;
    }
    out.failed[p] = failed;
  }
  for (let b = 0; b < buildings.count; b++) out.start[b + 1] = out.start[b + 1]! + out.start[b]!;
  return out;
}

// One bit per must the home fails, those it fails only by saying nothing, and the reasons.
function failedMusts(search: Search, house: number, room: number) {
  const out = { failed: 0, silent: 0, bits: 0 };
  search.wishes.musts.forEach((must, m) => {
    const fit = fitOf(must, house, room, search.thisYear);
    const isSilent = fit.met === null && fit.p < SILENCE_IS_NO;
    if (fit.met !== false && !isSilent) return;
    out.failed |= 1 << m;
    if (isSilent) out.silent |= 1 << m;
    out.bits |= mustBit(must.wish.fact);
  });
  return out;
}

// The reason a home is left out for that must. How many bedrooms is a question of layout.
export function mustBit(fact: FactKey): number {
  if (fact === "size_sqm") return BIT.too_small;
  return fact === "bedrooms" ? BIT.layout : BIT.must;
}

// Below the odds of a fact that adverts often leave out: silence about these usually means no.
const SILENCE_IS_NO = 0.2;

export function bitCount(bits: number): number {
  let count = 0;
  for (let rest = bits; rest !== 0; rest &= rest - 1) count++;
  return count;
}

export const firstReason = (failed: number): HomeExclusion =>
  REASONS.find((reason) => (failed & BIT[reason]) !== 0) ?? "closed";

export const mustFacts = (search: Search, bits: number): FactKey[] =>
  search.wishes.musts.flatMap(({ wish }, m) => ((bits >>> m) & 1 ? [wish.fact] : []));

// Whether a room would fit once it is free: everything but its price, its date and its status.
export function takesParty(search: Search): (room: number) => boolean {
  const { catalog, party, wishes } = search;
  const houseFailed = screenHouses(search);
  const rules = rulesOf(catalog);
  const { kind } = catalog.houses.numbers;
  return (room) => {
    const house = catalog.roomHouse[room]!;
    if (houseFailed[house] !== 0 || !accepted(party, rules, kind[house]!, house, room))
      return false;
    if (roomFailure(search, kind[house]!, room, 1) !== 0) return false;
    if (wishes.barred.some(({ read }) => read(house, room) === YES)) return false;
    return failedMusts(search, house, room).failed === 0;
  };
}
