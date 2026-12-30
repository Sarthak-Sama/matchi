import type { FactKey } from "../../contracts/facts.js";
import { FEE_KEYS, type FeeKey } from "../../contracts/fees.js";
import { FEE_COUNT, stayCostOfRow } from "../../domain/stay-cost.js";
import type { HomeFilter, HomeRanked, HomeSort, StayCost, StayCostLine } from "../types.js";
import { breakdownAt, reasonsFor } from "./explain.js";
import { lastConfirmedAt, sourceOf } from "./gate.js";
import { NOT_STATED, SHARE_HOUSE, YES } from "./inventory.js";
import { DAY_MS } from "./party.js";
import { houseIdOf, roomOfPlace, standingOf, type Place, type Ranking } from "./recommend.js";
import { newPricer, stayTermsOf, type Search } from "./screen.js";
import { passingRooms, type Scene } from "./units.js";
import { factReader, fitOf } from "./wishes.js";

const SIMILAR_SIZE = 0.1;
const SIMILAR_RENT = 0.03;

const positionsOf = (scene: Scene, place: Place): readonly number[] =>
  scene.units.group[place.unit] ?? [scene.units.position[place.unit]!];

export function stayOfRoom(scene: Scene, room: number): StayCost {
  const { search } = scene;
  const { fees } = search.catalog.rooms;
  const row = fees.subarray(room * FEE_COUNT, (room + 1) * FEE_COUNT);
  return stayCostOfRow(
    row,
    stayTermsOf(search, room, newPricer(search).terms),
    search.monthsAssumed,
  );
}

// What one person of a group pays when each has a room of their own: the average of the rooms.
function averageStay(stays: readonly StayCost[]): StayCost {
  const people = stays.length;
  const average = (key: "monthlyYen" | "cashKnownYen" | "sunkKnownYen" | "perMonthOverStayYen") =>
    Math.round(stays.reduce((sum, stay) => sum + stay[key], 0) / people);
  const lines = new Map<string, StayCostLine>();
  for (const line of stays.flatMap((stay) => stay.lines)) {
    const total = lines.get(line.item);
    lines.set(line.item, { ...line, yen: (total?.yen ?? 0) + line.yen });
  }
  return {
    ...stays[0]!,
    sharedBy: people,
    monthlyYen: average("monthlyYen"),
    cashKnownYen: average("cashKnownYen"),
    sunkKnownYen: average("sunkKnownYen"),
    perMonthOverStayYen: average("perMonthOverStayYen"),
    unknown: FEE_KEYS.filter((fee) => stays.some((stay) => stay.unknown.includes(fee))),
    lines: [...lines.values()].map((line) => ({ ...line, yen: Math.round(line.yen / people) })),
  };
}

function wishesMet(scene: Scene, rooms: readonly number[]): HomeRanked["wishes"] {
  const { search } = scene;
  return search.wishes.all.map((asked) => {
    const met = rooms.map(
      (room) => fitOf(asked, search.catalog.roomHouse[room]!, room, search.thisYear).met,
    );
    if (met.includes(false)) return { fact: asked.wish.fact, met: false };
    return { fact: asked.wish.fact, met: met.includes(null) ? null : true };
  });
}

function asksFor(scene: Scene, place: Place, unknown: readonly FeeKey[]): HomeRanked["asks"] {
  const { search, screened } = scene;
  const { party, catalog, profile, wishes } = search;
  const position = positionsOf(scene, place)[0]!;
  const room = screened.rooms[position]!;
  const house = catalog.roomHouse[room]!;
  const isShareHouse = catalog.houses.numbers.kind[house] === SHARE_HOUSE;
  const read = (fact: FactKey): number => factReader(catalog, fact)(house, room);
  const asks = new Set<HomeRanked["asks"][number]>();
  if (party.ownDoors && !isShareHouse) {
    if (read("friends_may_share") === NOT_STATED) asks.add("friends_may_share");
    if (screened.doors[position]! < 1) asks.add("own_doors");
  }
  const isCouple = party.people > 1 && !party.ownDoors;
  if (isCouple && read("two_people_ok") === NOT_STATED && read("couples_ok") === NOT_STATED) {
    asks.add("two_people_ok");
  }
  if (profile.home?.maxDeposit && unknown.includes("deposit")) asks.add("deposit");
  const kind = sourceOf(catalog, room)?.kind;
  if (place.gate !== null || (kind !== "owner" && kind !== "sample")) asks.add("availability");
  for (const must of wishes.musts) {
    if (fitOf(must, house, room, search.thisYear).met === null) asks.add(must.wish.fact);
  }
  for (const rule of ["women_only", "men_only"] as const) {
    const isSaid = wishes.all.some(({ wish }) => wish.fact === rule);
    if (read(rule) === YES && !isSaid) asks.add(rule);
  }
  return [...asks];
}

// Rooms in the same building that would make the same row twice.
function similarRooms(scene: Scene, place: Place): number {
  const { catalog } = scene.search;
  const { info, numbers } = catalog.rooms;
  const { monthlyYen, rooms } = scene.screened;
  const own = positionsOf(scene, place);
  const shown = own[0]!;
  const close = (a: number, b: number, share: number): boolean =>
    Math.abs(a - b) <= share * Math.max(a, b);
  return passingRooms(scene, place.building).filter((p) => {
    if (own.includes(p) || info[rooms[p]!]!.layout !== info[rooms[shown]!]!.layout) return false;
    const [size, shownSize] = [numbers.sizeSqm[rooms[p]!]!, numbers.sizeSqm[rooms[shown]!]!];
    const sameSize =
      Number.isNaN(size) || Number.isNaN(shownSize) || close(size, shownSize, SIMILAR_SIZE);
    return sameSize && close(monthlyYen[p]!, monthlyYen[shown]!, SIMILAR_RENT);
  }).length;
}

function otherAdverts(scene: Scene, place: Place): HomeRanked["alsoAt"] {
  const { search, screened } = scene;
  const { advertOf } = search.buildings;
  const { catalog } = search;
  const shown = positionsOf(scene, place).map((p) => screened.rooms[p]!);
  const adverts = new Set(shown.map((room) => advertOf[room]!));
  const others: HomeRanked["alsoAt"] = [];
  for (let p = screened.start[place.building]!; p < screened.start[place.building + 1]!; p++) {
    const room = screened.rooms[p]!;
    if (shown.includes(room) || !adverts.has(advertOf[room]!)) continue;
    if (!(catalog.rooms.numbers.rentYen[room]! > 0)) continue;
    others.push({
      roomId: catalog.roomIds[room]!,
      by: catalog.rooms.info[room]!.advertiser ?? sourceOf(catalog, room)?.name ?? "",
      stayYen: stayOfRoom(scene, room).perMonthOverStayYen,
    });
  }
  return others.sort((a, b) => a.stayYen - b.stayYen);
}

function opensOn(scene: Scene, place: Place): string | null {
  const last = Math.max(...positionsOf(scene, place).map((p) => scene.screened.opensAt[p]!));
  return last > scene.search.now ? new Date(last).toISOString().slice(0, 10) : null;
}

export function minutesByAnchor(search: Search, house: number): Record<string, number | null> {
  const minutes = search.profile.anchors.map((anchor, m) => {
    const known = (search.minutes[anchor.id]?.[house] ?? NaN) >= 0;
    return [anchor.id, known ? search.travel.used[m]![house]! : null] as const;
  });
  return Object.fromEntries(minutes);
}

export function rowOf(ranking: Ranking, place: Place): HomeRanked {
  const { scene } = ranking;
  const { search, screened } = scene;
  const { catalog } = search;
  const rooms = positionsOf(scene, place).map((p) => screened.rooms[p]!);
  const house = catalog.roomHouse[rooms[0]!]!;
  const stays = rooms.map((room) => stayOfRoom(scene, room));
  const stay = stays.length > 1 ? averageStay(stays) : stays[0]!;
  const breakdown = breakdownAt(ranking, place);
  return {
    houseId: houseIdOf(ranking, place),
    roomId: catalog.roomIds[rooms[0]!]!,
    roomIds: rooms.map((room) => catalog.roomIds[room]!),
    rank: place.rank,
    ...standingOf(ranking, place),
    gate: place.gate,
    wishes: wishesMet(scene, rooms),
    similar: similarRooms(scene, place),
    minutesByAnchor: minutesByAnchor(search, house),
    opensOn: opensOn(scene, place),
    stay,
    breakdown,
    alsoAt: otherAdverts(scene, place),
    ...reasonsFor(ranking, place, breakdown),
    unknown: stay.unknown,
    asks: asksFor(scene, place, stay.unknown),
  };
}

function sortKey(ranking: Ranking, sort: HomeSort): (place: Place) => number {
  const { scene } = ranking;
  const { screened, search } = scene;
  const { numbers, times } = search.catalog.rooms;
  const mean = (place: Place, values: Float64Array): number => {
    const positions = positionsOf(scene, place);
    return positions.reduce((sum, p) => sum + values[p]!, 0) / positions.length;
  };
  switch (sort) {
    case "best":
      return (place) => place.rank;
    case "monthly":
      return (place) => mean(place, screened.monthlyYen);
    case "move_in":
      return (place) => mean(place, screened.cashYen);
    case "commute":
      return (place) => {
        const house = search.catalog.roomHouse[roomOfPlace(ranking, place)]!;
        const isKnown = search.profile.anchors.every(
          (anchor) => (search.minutes[anchor.id]?.[house] ?? NaN) >= 0,
        );
        return isKnown ? search.travel.hours[house]! : Infinity;
      };
    case "size":
      return (place) => -(numbers.sizeSqm[roomOfPlace(ranking, place)]! || 0);
    case "newest":
      return (place) => -(times.firstSeenAt[roomOfPlace(ranking, place)]! || 0);
  }
}

export type SortedPlaces = Map<HomeSort, readonly Place[]>;

export function sortedPlaces(ranking: Ranking, sort: HomeSort, cache: SortedPlaces) {
  let places = cache.get(sort);
  if (!places) {
    const key = sortKey(ranking, sort);
    places = ranking.order
      .map((place) => ({ place, value: key(place) }))
      .sort((a, b) => a.value - b.value || a.place.rank - b.place.rank)
      .map(({ place }) => place);
    cache.set(sort, places);
  }
  return places;
}

export function matchesFilters(
  ranking: Ranking,
  only: readonly HomeFilter[],
): (place: Place) => boolean {
  const { catalog, now } = ranking.scene.search;
  const tests = only.map((filter): ((place: Place) => boolean) => {
    if ("confirmedToday" in filter) {
      return (place) =>
        place.gate === null &&
        now - lastConfirmedAt(catalog, roomOfPlace(ranking, place)) <= DAY_MS;
    }
    if ("share" in filter) {
      return (place) => {
        const house = catalog.roomHouse[roomOfPlace(ranking, place)]!;
        return (catalog.houses.numbers.kind[house] === SHARE_HOUSE) === filter.share;
      };
    }
    const read = factReader(catalog, filter.fact);
    return (place) => {
      const room = roomOfPlace(ranking, place);
      return read(catalog.roomHouse[room]!, room) === YES;
    };
  });
  return (place) => tests.every((test) => test(place));
}
