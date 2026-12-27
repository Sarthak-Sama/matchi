import { anchorCaps, firmCapMet } from "../firm-limits.js";
import type { HomeRelaxOption } from "../types.js";
import type { Ranking } from "./recommend.js";
import {
  BIT,
  limitsOf,
  minutesSd,
  moneyFailure,
  newPricer,
  payerYen,
  priceRoom,
} from "./screen.js";
import { SHARE_HOUSE } from "./inventory.js";
import { rowAt } from "./units.js";
import { averageLikedShare } from "./taste.js";
import { breakdownOf, vectorFrom } from "./utility.js";

const MONEY_STEPS = [1.05, 1.1, 1.2] as const;
const CAP_STEPS = [5, 10, 15] as const;

type Test = (position: number) => boolean;

// Buildings that would join the list if every room passing `test` were let in.
function gained(ranking: Ranking, test: Test): number[] {
  const { scene } = ranking;
  const { search, screened, units } = scene;
  const { buildings, catalog, party } = search;
  const positions: number[] = [];
  for (let b = 0; b < buildings.count; b++) {
    if (units.start[b + 1]! > units.start[b]!) continue;
    const rooms = new Map<number, number>();
    for (let p = screened.start[b]!; p < screened.start[b + 1]!; p++) {
      const advert = buildings.advertOf[screened.rooms[p]!]!;
      if (!rooms.has(advert) && test(p)) rooms.set(advert, p);
    }
    const [first] = rooms.values();
    if (first === undefined) continue;
    const kind = catalog.houses.numbers.kind[catalog.roomHouse[screened.rooms[first]!]!];
    const needed = party.ownDoors && kind === SHARE_HOUSE ? party.people : 1;
    const opens = [...rooms.values()].map((p) => screened.opensAt[p]!).sort((x, y) => x - y);
    const together = opens.some(
      (from, i) => (opens[i + needed - 1] ?? Infinity) - from <= party.maxGapMs,
    );
    if (together) positions.push(first);
  }
  return positions;
}

function bestOf(ranking: Ranking, positions: readonly number[]): string | null {
  const { scene, person } = ranking;
  const { catalog } = scene.search;
  let best: string | null = null;
  let bestYen = -Infinity;
  for (const p of positions) {
    const room = scene.screened.rooms[p]!;
    const row = rowAt(scene, p);
    const look = scene.lookOf(room);
    const liked = scene.taste && look ? averageLikedShare(scene.taste, look) : 0.5;
    const yen =
      breakdownOf(vectorFrom(scene, room, row, liked), person).total - row.missYen - row.waitYen;
    if (yen > bestYen) {
      bestYen = yen;
      best = catalog.houseIds[catalog.roomHouse[room]!]!;
    }
  }
  return best;
}

// What giving up one limit at a time would add. Only limits that keep something out are listed.
export function relaxHomes(ranking: Ranking): HomeRelaxOption[] {
  const { search, screened } = ranking.scene;
  const { profile, catalog } = search;
  const options: HomeRelaxOption[] = [];
  const offer = (
    limit: HomeRelaxOption["limit"],
    newValue: number | null,
    test: Test,
    about: Partial<Pick<HomeRelaxOption, "fact" | "anchorId">> = {},
  ): void => {
    const positions = gained(ranking, test);
    if (positions.length === 0) return;
    options.push({
      limit,
      fact: null,
      anchorId: null,
      ...about,
      newValue,
      homesGained: positions.length,
      bestHouseId: bestOf(ranking, positions),
    });
  };
  const onlyFails = (p: number, bit: number): boolean => (screened.failed[p]! & ~bit) === 0;

  const pricer = newPricer(search);
  const money = (
    limit: "budget" | "move_in_budget",
    key: "budget" | "cash",
    stated: { value: number; firm: boolean } | undefined,
  ): void => {
    if (!stated?.firm) return;
    for (const step of MONEY_STEPS) {
      const newValue = Math.round(stated.value * step);
      const limits = { ...limitsOf(search), [key]: payerYen(search, newValue) };
      offer(limit, newValue, (p) => {
        if (!onlyFails(p, BIT[limit])) return false;
        priceRoom(search, screened.rooms[p]!, pricer);
        return (moneyFailure(search, screened.rooms[p]!, limits, pricer) & BIT[limit]) === 0;
      });
    }
  };
  money("budget", "budget", profile.budget);
  money("move_in_budget", "cash", profile.home?.moveInBudget);
  offer("deposit", null, (p) => onlyFails(p, BIT.deposit));
  offer("key_money", null, (p) => onlyFails(p, BIT.key_money));
  offer("layout", null, (p) => onlyFails(p, BIT.layout));

  const walk = Math.max(0, ...(profile.home?.places ?? []).map((place) => place.maxWalk));
  for (const ring of search.inventory.placeRings ?? []) {
    const stations = new Set(ring.stations);
    offer("place", ring.km, (p) => {
      if (!onlyFails(p, BIT.place)) return false;
      const { access } = catalog.houses.info[catalog.roomHouse[screened.rooms[p]!]!]!;
      return access.some((stop) => stop.walkMinutes <= walk && stations.has(stop.stationGroupId));
    });
  }

  const caps = anchorCaps(profile);
  profile.anchors.forEach((anchor, relaxed) => {
    const cap = caps[relaxed];
    if (!cap?.firm) return;
    for (const step of CAP_STEPS) {
      const withinAll: Test = (p) => {
        if (!onlyFails(p, BIT.commute_cap)) return false;
        const house = catalog.roomHouse[screened.rooms[p]!]!;
        return caps.every((other, m) => {
          const minutes = search.minutes[profile.anchors[m]!.id]?.[house] ?? NaN;
          if (!other?.firm || !(minutes >= 0)) return true;
          const limit = other.value + (m === relaxed ? step : 0);
          return firmCapMet(minutes, limit, minutesSd(search, house, minutes));
        });
      };
      offer("commute_cap", cap.value + step, withinAll, { anchorId: anchor.id });
    }
  });

  const mustBits = BIT.must | BIT.too_small;
  search.wishes.musts.forEach(({ wish }, m) => {
    const without: Test = (p) =>
      onlyFails(p, mustBits) && (screened.failedMusts[p]! & ~(1 << m)) === 0;
    offer("must", null, without, { fact: wish.fact });
  });
  return options;
}
