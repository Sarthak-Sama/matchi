import { FACTS, type FactKey, type Wish } from "../../contracts/facts.js";
import { NO, NOT_STATED, YES, YES_NO_COUNT, factColumn, type Catalog } from "./inventory.js";

const UNSTATED = 0.4;
const UNSTATED_USUALLY_NO = 0.1;
const NEAR_MISS_SHARE = 0.25;
const FULL_LIST = 4;
// Saying "avoid" about one of these means the person could not move in.
const SHUTS_OUT: ReadonlySet<FactKey> = new Set(["women_only", "japanese_needed"]);

export interface Fit {
  // How sure we are that the wish is met, after "avoid" is turned round.
  p: number;
  met: boolean | null;
}

type Read = (house: number, room: number) => number;
interface Asked {
  wish: Wish;
  read: Read;
}
export interface Wishes {
  all: Asked[];
  musts: Asked[];
  wants: Asked[];
  // Rules the person said they cannot meet, such as a house for women only.
  barred: Asked[];
}

function numberReader(catalog: Catalog, fact: FactKey): Read {
  const house = catalog.houses.numbers;
  const room = catalog.rooms.numbers;
  switch (fact) {
    case "size_sqm":
      return (_, r) => room.sizeSqm[r]!;
    case "bedrooms":
      return (_, r) => room.bedrooms[r]!;
    case "floor":
      return (_, r) => room.floor[r]!;
    case "built_year":
      return (h) => house.yearBuilt[h]!;
    case "walk_minutes":
      return (h) => house.walk[h]!;
    case "min_age":
      return (h, r) => (room.minAge[r]! >= 0 ? room.minAge[r]! : house.minAge[h]!);
    default:
      return (h, r) => (room.maxAge[r]! >= 0 ? room.maxAge[r]! : house.maxAge[h]!);
  }
}

// Yes, no or not stated for a yes-or-no fact, else its number. The room's own word wins.
export function factReader(catalog: Catalog, fact: FactKey): Read {
  if (FACTS[fact].kind === "number") return numberReader(catalog, fact);
  const column = factColumn(fact);
  const { yearRenovated } = catalog.houses.numbers;
  const ofRoom = catalog.rooms.facts;
  const ofHouse = catalog.houses.facts;
  return (h, r) => {
    const stated = ofRoom[r * YES_NO_COUNT + column]! || ofHouse[h * YES_NO_COUNT + column]!;
    if (stated !== NOT_STATED || fact !== "renovated") return stated;
    return yearRenovated[h]! > 0 ? YES : NOT_STATED;
  };
}

export function readWishes(catalog: Catalog, wishes: readonly Wish[]): Wishes {
  const all = wishes.map((wish) => ({ wish, read: factReader(catalog, wish.fact) }));
  return {
    all,
    musts: all.filter(({ wish }) => wish.strength === "must"),
    wants: all.filter(({ wish }) => wish.strength !== "must"),
    barred: all.filter(({ wish }) => wish.strength === "avoid" && SHUTS_OUT.has(wish.fact)),
  };
}

const missShare = (miss: number, span: number): number => Math.max(0, 1 - miss / span);

// A year is not a size: 1990 is not "nearly 2011", so its margin is a quarter of the age allowed.
const marginOf = (fact: FactKey, limit: number, thisYear: number): number =>
  NEAR_MISS_SHARE *
  (fact === "built_year" ? Math.max(FULL_LIST, thisYear - limit) : Math.max(1, Math.abs(limit)));

function numberFit(wish: Wish, value: number, thisYear: number): Fit {
  // No stated age rule means none.
  if (Number.isNaN(value)) {
    const isRule = FACTS[wish.fact].group === "rule";
    return isRule ? { p: 1, met: true } : { p: UNSTATED, met: null };
  }
  let p = 1;
  if (wish.min !== undefined && value < wish.min) {
    p = missShare(wish.min - value, marginOf(wish.fact, wish.min, thisYear));
  }
  if (wish.max !== undefined && value > wish.max) {
    p = Math.min(p, missShare(value - wish.max, marginOf(wish.fact, wish.max, thisYear)));
  }
  const within =
    (wish.min === undefined || value >= wish.min) && (wish.max === undefined || value <= wish.max);
  return { p, met: within };
}

function statedFit(wish: Wish, value: number): Fit {
  if (value === YES) return { p: 1, met: true };
  if (value === NO) return { p: 0, met: false };
  return { p: FACTS[wish.fact].silenceMeansNo ? UNSTATED_USUALLY_NO : UNSTATED, met: null };
}

export function fitOf({ wish, read }: Asked, house: number, room: number, thisYear: number): Fit {
  const value = read(house, room);
  const fit =
    FACTS[wish.fact].kind === "number"
      ? numberFit(wish, value, thisYear)
      : statedFit(wish, value);
  if (wish.strength !== "avoid") return fit;
  return { p: 1 - fit.p, met: fit.met === null ? null : !fit.met };
}

export function wishScore(wishes: Wishes, house: number, room: number, thisYear: number): number {
  let met = 0;
  let asked = 0;
  for (const want of wishes.wants) {
    const weight = want.wish.strength === "want_a_lot" ? 2 : 1;
    met += weight * fitOf(want, house, room, thisYear).p;
    asked += weight;
  }
  return met / Math.max(FULL_LIST, asked);
}
