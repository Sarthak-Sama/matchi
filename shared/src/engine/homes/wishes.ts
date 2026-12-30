import {
  DERIVED_FACTS,
  FACTS,
  silenceIsNo,
  type FactKey,
  type Wish,
} from "../../contracts/facts.js";
import {
  NO,
  NOT_STATED,
  SHARE_HOUSE,
  YES,
  YES_NO_COUNT,
  factColumn,
  type Catalog,
} from "./inventory.js";

const UNSTATED = 0.4;
const UNSTATED_USUALLY_NO = 0.1;
const NEAR_MISS_SHARE = 0.25;
const FULL_LIST = 4;
// Saying "avoid" about one of these means the person could not move in.
const SHUTS_OUT: ReadonlySet<FactKey> = new Set(["women_only", "men_only", "japanese_needed"]);

export interface Fit {
  // How sure we are that the wish is met, after "avoid" is turned round.
  p: number;
  met: boolean | null;
}

type Read = (house: number, room: number) => number;
interface Asked {
  wish: Wish;
  read: Read;
  // Whether an advert for this house that says nothing usually means no.
  silenceIsNo: (house: number) => boolean;
  // A bedroom count, such as the one a 2LDK asks for, describes a flat or a house. In a share house
  // each person takes a room, and the party rules say whether there are enough.
  isBeside: (house: number) => boolean;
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

// What the advert itself says. The room's own word wins.
function statedReader(catalog: Catalog, fact: FactKey): Read {
  const column = factColumn(fact);
  const ofRoom = catalog.rooms.facts;
  const ofHouse = catalog.houses.facts;
  return (h, r) => ofRoom[r * YES_NO_COUNT + column]! || ofHouse[h * YES_NO_COUNT + column]!;
}

const asStated = (value: boolean | undefined): number => {
  if (value === undefined) return NOT_STATED;
  return value ? YES : NO;
};

// Yes, no or not stated for a yes-or-no fact, else its number.
export function factReader(catalog: Catalog, fact: FactKey): Read {
  if (FACTS[fact].kind === "number") return numberReader(catalog, fact);
  const stated = statedReader(catalog, fact);
  if (fact === "renovated") {
    const { yearRenovated } = catalog.houses.numbers;
    return (h, r) => stated(h, r) || (yearRenovated[h]! > 0 ? YES : NOT_STATED);
  }
  const derive = DERIVED_FACTS[fact];
  if (!derive) return stated;
  const { floor } = catalog.rooms.numbers;
  return (h, r) => {
    const read = (other: FactKey): boolean | undefined => {
      const value = statedReader(catalog, other)(h, r);
      return value === NOT_STATED ? undefined : value === YES;
    };
    return asStated(derive(read, floor[r]!));
  };
}

export function askedOf(catalog: Catalog, wish: Wish): Asked {
  const { kind } = catalog.houses.numbers;
  return {
    wish,
    read: factReader(catalog, wish.fact),
    silenceIsNo: (house) => silenceIsNo(wish.fact, kind[house] === SHARE_HOUSE),
    isBeside: (house) => wish.fact === "bedrooms" && kind[house] === SHARE_HOUSE,
  };
}

export function readWishes(catalog: Catalog, wishes: readonly Wish[]): Wishes {
  const all = wishes.map((wish) => askedOf(catalog, wish));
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

function statedFit(value: number, isSilenceNo: boolean): Fit {
  if (value === YES) return { p: 1, met: true };
  if (value === NO) return { p: 0, met: false };
  return { p: isSilenceNo ? UNSTATED_USUALLY_NO : UNSTATED, met: null };
}

export function fitOf(asked: Asked, house: number, room: number, thisYear: number): Fit {
  const { wish, read } = asked;
  if (asked.isBeside(house)) return { p: 1, met: true };
  const value = read(house, room);
  const fit =
    FACTS[wish.fact].kind === "number"
      ? numberFit(wish, value, thisYear)
      : statedFit(value, asked.silenceIsNo(house));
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
