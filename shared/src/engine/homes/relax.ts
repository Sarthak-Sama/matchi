import type { FactKey } from "../../contracts/facts.js";
import { anchorCaps } from "../firm-limits.js";
import type { HomeChange, HomeGate, HomeNearMiss, HomeRelaxOption } from "../types.js";
import { gateOf } from "./gate.js";
import { SHARE_HOUSE, YES } from "./inventory.js";
import { minutesByAnchor, stayOfRoom } from "./list.js";
import { DAY_MS, roomGroups } from "./party.js";
import type { Place, Ranking } from "./recommend.js";
import { oddYen } from "./rent-fit.js";
import {
  BIT,
  limitsOf,
  moneyFailure,
  mustBit,
  mustFacts,
  newPricer,
  payerYen,
  priceRoom,
  walkToPlace,
  type Search,
} from "./screen.js";
import { averageLikedShare } from "./taste.js";
import { goneOdds, rowAt, rowFor, unsaidMusts, type Scene, type UnitRow } from "./units.js";
import { breakdownOf, vectorFrom } from "./utility.js";

// Each step with how big a thing it is to ask; giving a limit up altogether counts as 3.
const BUDGET_STEPS = [
  [1.05, 1],
  [1.1, 2],
  [1.2, 4],
] as const;
// Paid once, so further from what they said is still worth hearing when nothing else opens a home.
const CASH_STEPS = [...BUDGET_STEPS, [1.5, 8]] as const;
const COMMUTE_STEPS = [
  [5, 1],
  [10, 2],
  [15, 3],
] as const;
const GIVEN_UP = 3;
const ROUND_YEN = 1_000;

const FEW_HOMES = 10;
const CHANGES_SHOWN = 3;
const SMALL_STEP = 2;
// Better than the top pick by twice what still counts as "near" it.
const BETTER_SHARE = 0.06;

interface Step {
  change: HomeChange;
  size: number;
}

interface Limit {
  bits: number;
  steps: readonly Step[];
  fails(position: number): boolean;
  // The first step that lets the room in; steps.length when none does.
  firstStep(position: number): number;
}

const changeOf = (limit: HomeChange["limit"], about: Partial<HomeChange>): HomeChange => ({
  limit,
  fact: null,
  anchorId: null,
  from: null,
  newValue: null,
  ...about,
});

const always = (): boolean => true;
const firstWhere = (steps: readonly Step[], opens: (step: Step) => boolean): number => {
  const found = steps.findIndex(opens);
  return found < 0 ? steps.length : found;
};

function givenUp(
  limit: HomeChange["limit"],
  bits: number,
  fails: Limit["fails"] = always,
  fact: FactKey | null = null,
): Limit {
  const steps = [{ change: changeOf(limit, { fact }), size: GIVEN_UP }];
  return { bits, steps, fails, firstStep: () => 0 };
}

function moneyLimits({ scene }: Ranking): Limit[] {
  const { search, screened } = scene;
  const { profile } = search;
  const pricer = newPricer(search);
  const none = { budget: null, cash: null, deposit: null, keyMoney: null };
  const limitOf = (
    limit: "budget" | "move_in_budget",
    stated: { value: number; firm: boolean } | undefined,
    sizes: readonly (readonly [number, number])[],
  ): Limit[] => {
    if (!stated?.firm) return [];
    const from = stated.value;
    const steps = sizes.map(([times, size]) => {
      const newValue = Math.ceil((from * times) / ROUND_YEN) * ROUND_YEN;
      return { change: changeOf(limit, { from, newValue }), size };
    });
    const firstStep = (p: number): number => {
      const room = screened.rooms[p]!;
      priceRoom(search, room, pricer);
      return firstWhere(steps, ({ change }) => {
        const yen = payerYen(search, change.newValue!);
        const raised = limit === "budget" ? { ...none, budget: yen } : { ...none, cash: yen };
        return moneyFailure(search, room, raised, pricer) === 0;
      });
    };
    return [{ bits: BIT[limit], steps, fails: always, firstStep }];
  };
  return [
    ...limitOf("move_in_budget", profile.home?.moveInBudget, CASH_STEPS),
    ...limitOf("budget", profile.budget, BUDGET_STEPS),
  ];
}

function commuteLimits({ scene }: Ranking): Limit[] {
  const { search, screened } = scene;
  const caps = anchorCaps(search.profile);
  return search.profile.anchors.flatMap((anchor, m) => {
    const cap = caps[m];
    if (!cap?.firm) return [];
    const steps = COMMUTE_STEPS.map(([more, size]) => {
      const about = { anchorId: anchor.id, from: cap.value, newValue: cap.value + more };
      return { change: changeOf("commute_cap", about), size };
    });
    const within = (p: number, limit: number): boolean => {
      const house = search.catalog.roomHouse[screened.rooms[p]!]!;
      const minutes = search.minutes[anchor.id]?.[house] ?? NaN;
      return !(minutes >= 0) || minutes <= limit;
    };
    return [
      {
        bits: BIT.commute_cap,
        steps,
        fails: (p) => !within(p, cap.value),
        firstStep: (p) => firstWhere(steps, ({ change }) => within(p, change.newValue!)),
      },
    ];
  });
}

function placeLimit({ scene }: Ranking): Limit {
  const { search, screened } = scene;
  const rings = search.inventory.placeRings ?? [];
  if (rings.length === 0) return givenUp("place", BIT.place);
  const walk = walkToPlace(search.profile);
  const stations = rings.map((ring) => new Set(ring.stations));
  const { catalog } = search;
  return {
    bits: BIT.place,
    steps: rings.map(({ km }, i) => ({
      change: changeOf("place", { newValue: km }),
      size: i + 1,
    })),
    fails: always,
    firstStep: (p) => {
      const { access } = catalog.houses.info[catalog.roomHouse[screened.rooms[p]!]!]!;
      const near = access.filter((stop) => stop.walkMinutes <= walk);
      const ring = stations.findIndex((ids) => near.some((stop) => ids.has(stop.stationGroupId)));
      return ring < 0 ? rings.length : ring;
    },
  };
}

function otherLimits(ranking: Ranking): Limit[] {
  const { search, screened } = ranking.scene;
  // Naming a layout asks for its bedrooms too, so giving it up gives up both.
  const hasLayouts = search.profile.home?.layouts !== undefined;
  return [
    placeLimit(ranking),
    ...(hasLayouts ? [givenUp("layout", BIT.layout)] : []),
    givenUp("deposit", BIT.deposit),
    givenUp("key_money", BIT.key_money),
    ...search.wishes.musts.flatMap(({ wish }, m) => {
      if (hasLayouts && wish.fact === "bedrooms") return [];
      const isUnmet = (p: number): boolean => ((screened.failedMusts[p]! >>> m) & 1) === 1;
      return [givenUp("must", mustBit(wish.fact), isUnmet, wish.fact)];
    }),
  ];
}

// A room, and the step it needs of each limit that keeps it out.
interface NearRoom {
  position: number;
  needs: { limit: number; step: number }[];
}

// The rooms of every building that has no home in the list, that few enough changes would let in.
function nearRooms(ranking: Ranking, limits: readonly Limit[], most: number): NearRoom[][] {
  const { search, screened, units } = ranking.scene;
  const covered = limits.reduce((bits, limit) => bits | limit.bits, 0);
  const needsOf = (position: number): NearRoom["needs"] | null => {
    const failed = screened.failed[position]!;
    if ((failed & ~covered) !== 0) return null;
    const needs: NearRoom["needs"] = [];
    for (const [l, limit] of limits.entries()) {
      if ((failed & limit.bits) === 0 || !limit.fails(position)) continue;
      if (needs.length === most) return null;
      const step = limit.firstStep(position);
      if (step === limit.steps.length) return null;
      needs.push({ limit: l, step });
    }
    return needs;
  };
  const found: NearRoom[][] = [];
  for (let b = 0; b < search.buildings.count; b++) {
    if (units.start[b + 1]! > units.start[b]!) continue;
    const rooms: NearRoom[] = [];
    for (let position = screened.start[b]!; position < screened.start[b + 1]!; position++) {
      const needs = needsOf(position);
      if (needs) rooms.push({ position, needs });
    }
    if (rooms.some(({ needs }) => needs.length > 0)) found.push(rooms);
  }
  return found;
}

type Allowed = ReadonlyMap<number, number>;

const lets = (allowed: Allowed, { needs }: NearRoom): boolean =>
  needs.every(({ limit, step }) => step <= (allowed.get(limit) ?? -1));

const isShareHouse = ({ search, screened }: Scene, position: number): boolean => {
  const { houses, roomHouse } = search.catalog;
  return houses.numbers.kind[roomHouse[screened.rooms[position]!]!] === SHARE_HOUSE;
};

// The rooms that would join, for each building where they are enough for everyone.
function opened(ranking: Ranking, near: readonly NearRoom[][], allowed: Allowed): number[][] {
  const { scene } = ranking;
  const { party, buildings } = scene.search;
  const { opensAt, rooms: roomAt } = scene.screened;
  const found: number[][] = [];
  for (const rooms of near) {
    const joining = rooms.filter((room) => lets(allowed, room)).map(({ position }) => position);
    if (joining.length === 0) continue;
    if (party.ownDoors && isShareHouse(scene, joining[0]!)) {
      const adverts = new Map(joining.map((p) => [buildings.advertOf[roomAt[p]!]!, opensAt[p]!]));
      const opens = [...adverts.values()].sort((a, b) => a - b);
      const last = party.people - 1;
      if (!opens.some((from, i) => (opens[i + last] ?? Infinity) - from <= party.maxGapMs)) {
        continue;
      }
    }
    found.push(joining);
  }
  return found;
}

interface Best {
  positions: readonly number[];
  value: number;
  gate: HomeGate | null;
}

// One that can be a pick comes before a better one nobody has confirmed.
const isBefore = (a: Best, b: Best | null): boolean => {
  if (!b) return true;
  const [sure, otherSure] = [a.gate === null, b.gate === null];
  return sure === otherSure ? a.value > b.value : sure;
};

function gateOfRooms({ search, screened }: Scene, positions: readonly number[]): HomeGate | null {
  for (const p of positions) {
    const gate = gateOf(search.catalog, screened.rooms[p]!, search.now);
    if (gate !== null) return gate;
  }
  return null;
}

function worth(ranking: Ranking, scene: Scene, position: number, row: UnitRow): number {
  const room = scene.screened.rooms[position]!;
  const look = scene.lookOf(room);
  const liked = scene.taste && look ? averageLikedShare(scene.taste, look) : 0.5;
  const { total } = breakdownOf(vectorFrom(scene, room, row, liked), ranking.person);
  return total - row.missYen - row.waitYen;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

// The best set of different rooms, one for each person, that open close enough together.
function bestGroup(
  scene: Scene,
  positions: readonly number[],
  valueOf: (position: number) => number,
): Best | null {
  const { party } = scene.search;
  const { opensAt } = scene.screened;
  let best: Best | null = null;
  for (const group of roomGroups(
    positions,
    party.people,
    party.maxGapMs,
    valueOf,
    (p) => opensAt[p]!,
  )) {
    const next = { positions: group, value: mean(group.map(valueOf)), gate: null };
    const candidate = { ...next, gate: gateOfRooms(scene, group) };
    if (isBefore(candidate, best)) best = candidate;
  }
  return best;
}

function newJudge(ranking: Ranking): (buildings: readonly number[][]) => Best | null {
  const { scene } = ranking;
  const { party, buildings: known } = scene.search;
  const values = new Map<number, number>();
  const valueOf = (p: number): number => {
    let value = values.get(p);
    if (value === undefined) {
      value = worth(ranking, scene, p, rowAt(scene, p));
      values.set(p, value);
    }
    return value;
  };
  return (buildings) => {
    let best: Best | null = null;
    for (const positions of buildings) {
      if (party.ownDoors && isShareHouse(scene, positions[0]!)) {
        const byAdvert = new Map<number, number>();
        for (const p of positions) {
          const advert = known.advertOf[scene.screened.rooms[p]!]!;
          const rival = byAdvert.get(advert);
          if (rival === undefined || valueOf(p) > valueOf(rival)) byAdvert.set(advert, p);
        }
        const group = bestGroup(scene, [...byAdvert.values()], valueOf);
        if (group && isBefore(group, best)) best = group;
        continue;
      }
      for (const p of positions) {
        const one = { positions: [p], value: valueOf(p), gate: gateOfRooms(scene, [p]) };
        if (isBefore(one, best)) best = one;
      }
    }
    return best;
  };
}

interface Offer {
  steps: Step[];
  homesGained: number;
  best: Best;
}

type Try = (allowed: Allowed) => Offer | null;

function newTry(ranking: Ranking, limits: readonly Limit[], most: number): Try {
  const near = nearRooms(ranking, limits, most);
  const judge = newJudge(ranking);
  return (allowed) => {
    const homes = opened(ranking, near, allowed);
    const best = judge(homes);
    if (!best) return null;
    const steps = [...allowed].map(([limit, step]) => limits[limit]!.steps[step]!);
    return { steps, homesGained: homes.length, best };
  };
}

const sizeOf = (steps: readonly Step[]): number => steps.reduce((sum, { size }) => sum + size, 0);

// Every single change, step by step, leaving out steps that add nothing to the one before.
function singleOffers(limits: readonly Limit[], attempt: Try): Offer[][] {
  return limits.map(({ steps }, limit) => {
    const offers: Offer[] = [];
    for (let step = 0; step < steps.length; step++) {
      const offer = attempt(new Map([[limit, step]]));
      if (offer && offer.homesGained > (offers.at(-1)?.homesGained ?? 0)) offers.push(offer);
    }
    return offers;
  });
}

// The two changes that ask the least and open something together; the better home settles a tie.
function smallestPair(limits: readonly Limit[], attempt: Try): Offer | null {
  const bySize = new Map<number, Allowed[]>();
  limits.forEach((a, i) =>
    a.steps.forEach((first, s) =>
      limits.slice(i + 1).forEach((b, rest) =>
        b.steps.forEach((second, t) => {
          const size = sizeOf([first, second]);
          const allowed = new Map([
            [i, s],
            [i + 1 + rest, t],
          ]);
          bySize.set(size, [...(bySize.get(size) ?? []), allowed]);
        }),
      ),
    ),
  );
  for (const size of [...bySize.keys()].sort((a, b) => a - b)) {
    let found: Offer | null = null;
    for (const allowed of bySize.get(size)!) {
      const offer = attempt(allowed);
      if (offer && isBefore(offer.best, found?.best ?? null)) found = offer;
    }
    if (found) return found;
  }
  return null;
}

const houseIdAt = ({ search, screened }: Scene, position: number): string =>
  search.catalog.houseIds[search.catalog.roomHouse[screened.rooms[position]!]!]!;

// What giving up one limit at a time would add, or, when no single one adds a home, the smallest
// two together. Only limits that keep something out are listed.
export function relaxHomes(ranking: Ranking): HomeRelaxOption[] {
  const limits = [...otherLimits(ranking), ...commuteLimits(ranking), ...moneyLimits(ranking)];
  const singles = singleOffers(limits, newTry(ranking, limits, 1)).flat();
  const pair = singles.length === 0 ? smallestPair(limits, newTry(ranking, limits, 2)) : null;
  return (pair ? [pair] : singles).map(({ steps, homesGained, best }) => ({
    changes: steps.map(({ change }) => change),
    homesGained,
    bestHouseId: houseIdAt(ranking.scene, best.positions[0]!),
  }));
}

function describe(
  scene: Scene,
  kind: HomeNearMiss["kind"],
  { steps, homesGained, best }: Offer,
  isBetter: boolean,
): HomeNearMiss {
  const { search, screened } = scene;
  const { catalog } = search;
  const rooms = best.positions.map((p) => screened.rooms[p]!);
  return {
    kind,
    changes: steps.map(({ change }) => change),
    homesGained,
    isBetter,
    best: {
      houseId: houseIdAt(scene, best.positions[0]!),
      houseIds: best.positions.map((p) => houseIdAt(scene, p)),
      roomIds: rooms.map((room) => catalog.roomIds[room]!),
      stays: rooms.map((room) => stayOfRoom(scene, room)),
      minutesByAnchor: minutesByAnchor(search, catalog.roomHouse[rooms[0]!]!),
      gate: best.gate,
    },
  };
}

// With few homes, the smallest change of each limit that opens more, or the smallest two together.
// With many, only a small step to a home that suits them clearly better. Giving up a place or a
// must has no price here, so a home found that way is never called better.
export function nearMissesOf(ranking: Ranking, top: Place | undefined): HomeNearMiss[] {
  const { scene, order, averageValues } = ranking;
  const topValue = top ? averageValues[top.unit]! : Infinity;
  const margin = BETTER_SHARE * scene.search.belief.scale;
  const isBetter = ({ best }: Offer): boolean =>
    best.gate === null && best.value >= topValue + margin;
  const priced = [...commuteLimits(ranking), ...moneyLimits(ranking)];
  const isPriced = ({ steps }: Offer): boolean =>
    steps.every(({ change }) => priced.some((l) => l.steps[0]!.change.limit === change.limit));
  const isFew = order.length < FEW_HOMES;

  const offers = isFew
    ? smallChanges(ranking, [...otherLimits(ranking), ...priced], order.length === 0)
    : betterChange(ranking, priced, isBetter);
  const found = offers.map((offer) =>
    describe(scene, "change", offer, isPriced(offer) && isBetter(offer)),
  );
  const flats = flatsEach(ranking);
  if (flats && (isFew || isBetter(flats.offer))) {
    found.push(describe(flats.scene, "flats_each", flats.offer, isBetter(flats.offer)));
  }
  return found.sort((a, b) => Number(b.isBetter) - Number(a.isBetter));
}

function smallChanges(ranking: Ranking, limits: readonly Limit[], nothingFits: boolean): Offer[] {
  const attempt = newTry(ranking, limits, 1);
  const singles = limits.flatMap(({ steps }, limit) => {
    for (let step = 0; step < steps.length; step++) {
      const offer = attempt(new Map([[limit, step]]));
      if (offer) return [offer];
    }
    return [];
  });
  if (singles.length > 0 || !nothingFits) {
    return singles
      .sort((a, b) => sizeOf(a.steps) - sizeOf(b.steps) || b.homesGained - a.homesGained)
      .slice(0, CHANGES_SHOWN);
  }
  const pair = smallestPair(limits, newTry(ranking, limits, 2));
  return pair ? [pair] : [];
}

function betterChange(
  ranking: Ranking,
  limits: readonly Limit[],
  isBetter: (offer: Offer) => boolean,
): Offer[] {
  const small = limits.map((limit) => ({
    ...limit,
    steps: limit.steps.filter(({ size }) => size <= SMALL_STEP),
  }));
  const attempt = newTry(ranking, small, 1);
  let found: Offer | null = null;
  small.forEach(({ steps }, limit) => {
    for (let step = 0; step < steps.length; step++) {
      const offer = attempt(new Map([[limit, step]]));
      if (!offer || !isBetter(offer)) continue;
      if (!found || offer.best.value > found.best.value) found = offer;
      return;
    }
  });
  return found ? [found] : [];
}

// Friends in two flats

// What only matters when people live in one flat.
const ABOUT_SHARING: ReadonlySet<FactKey> = new Set<FactKey>([
  "friends_may_share",
  "two_people_ok",
  "couples_ok",
  "bedrooms",
]);
const SHARING_BITS =
  BIT.not_enough_rooms |
  BIT.walk_through |
  BIT.layout |
  BIT.house_rule |
  BIT.must |
  BIT.too_small |
  BIT.deposit |
  BIT.key_money |
  BIT.budget |
  BIT.move_in_budget;
const SAME_SIZE_SQM = 0.5;

// Each person as someone who lives alone, with the same limits for each payer.
const eachAlone = (search: Search): Search => ({
  ...search,
  party: { ...search.party, ownDoors: false, people: 1, bedrooms: 1, sharedRoomOk: false },
});

// Agents advertise one flat at a time, so a building is known by its name, year and town.
function buildingKey({ search, screened }: Scene, position: number): string {
  const { houses, roomHouse } = search.catalog;
  const house = roomHouse[screened.rooms[position]!]!;
  const { nameJa } = houses.info[house]!;
  const { yearBuilt, locality } = houses.numbers;
  if (nameJa === "" || Number.isNaN(yearBuilt[house]!) || locality[house]! < 0) {
    return `#${String(search.buildings.ofHouse[house]!)}`;
  }
  return `${nameJa.normalize("NFKC")}|${String(yearBuilt[house]!)}|${String(locality[house]!)}`;
}

// Two adverts from different pages may be one flat, unless its floor or its size tells them apart.
function areTwoFlats({ search, screened }: Scene, a: number, b: number): boolean {
  const { catalog, buildings } = search;
  const [x, y] = [screened.rooms[a]!, screened.rooms[b]!];
  if (buildings.advertOf[x] === buildings.advertOf[y]) return false;
  if (catalog.roomHouse[x] === catalog.roomHouse[y]) return true;
  const { floor, sizeSqm } = catalog.rooms.numbers;
  return (
    Math.abs(floor[x]! - floor[y]!) >= 1 || Math.abs(sizeSqm[x]! - sizeSqm[y]!) > SAME_SIZE_SQM
  );
}

// A flat each in one building: every flat meets every need for one person, at one person's price.
function flatsEach(ranking: Ranking): { scene: Scene; offer: Offer } | null {
  const shared = ranking.scene;
  if (!shared.search.party.ownDoors) return null;
  const { screened } = shared;
  const search = eachAlone(shared.search);
  const scene: Scene = { ...shared, search };
  const { catalog, wishes } = search;
  const { people } = shared.search.party;
  const pricer = newPricer(search);
  const limits = limitsOf(search);
  const fitsOne = (p: number): boolean => {
    if ((screened.failed[p]! & ~SHARING_BITS) !== 0 || isShareHouse(shared, p)) return false;
    if (mustFacts(search, screened.failedMusts[p]!).some((fact) => !ABOUT_SHARING.has(fact))) {
      return false;
    }
    const room = screened.rooms[p]!;
    if (wishes.barred.some(({ read }) => read(catalog.roomHouse[room]!, room) === YES)) {
      return false;
    }
    priceRoom(search, room, pricer);
    return moneyFailure(search, room, limits, pricer) === 0;
  };
  const byBuilding = new Map<string, number[]>();
  for (let p = 0; p < screened.rooms.length; p++) {
    if (!fitsOne(p)) continue;
    const key = buildingKey(shared, p);
    byBuilding.set(key, [...(byBuilding.get(key) ?? []), p]);
  }

  const valueOf = (p: number): number => {
    const room = screened.rooms[p]!;
    priceRoom(search, room, pricer);
    const { price, extra } = pricer;
    const once = price.sunkYen / search.months + extra.monthlyMeanYen;
    const misses =
      goneOdds(search, room) + unsaidMusts(search, room).reduce((sum, odds) => sum + odds, 0);
    const odd = oddYen(shared.search, screened, shared.fits, p);
    const waitDays = (screened.opensAt[p]! - search.now) / DAY_MS;
    const row = rowFor(scene, room, price.monthlyYen, once, odd, misses, waitDays);
    return worth(ranking, scene, p, row);
  };
  let best: Best | null = null;
  let homesGained = 0;
  for (const positions of byBuilding.values()) {
    if (positions.length < people) continue;
    const values = new Map(positions.map((p) => [p, valueOf(p)]));
    const different: number[] = [];
    for (const p of [...positions].sort((a, b) => values.get(b)! - values.get(a)! || a - b)) {
      if (different.every((other) => areTwoFlats(shared, p, other))) different.push(p);
    }
    const group = bestGroup(shared, different, (p) => values.get(p)!);
    if (!group) continue;
    homesGained++;
    if (isBefore(group, best)) best = group;
  }
  return best && { scene, offer: { steps: [], homesGained, best } };
}
