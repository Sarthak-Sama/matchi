import { FEE_KEYS, UNKNOWN_FEES } from "@tokyo/shared";
import type {
  Bedroom,
  FeeKey,
  Fees,
  HomeKind,
  RentTerm,
  RoomRecord,
  RoomStatus,
} from "@tokyo/shared";

import { roomFacts, type Building } from "./facts.js";
import { feePrior } from "./fee-priors.js";
import { clamp, roundTo, type Random } from "./random.js";

// A room before it has a price or an id.
export type UnitDraft = Pick<
  RoomRecord,
  | "label"
  | "roomType"
  | "layout"
  | "sizeSqm"
  | "floor"
  | "ownBath"
  | "ownToilet"
  | "ownKitchen"
  | "furnished"
  | "bedrooms"
  | "facts"
>;

interface Layout {
  name: string;
  sqm: readonly [number, number];
  bedrooms: number;
  weight: number;
}

const layout = (
  name: string,
  low: number,
  high: number,
  bedrooms: number,
  weight: number,
): Layout => ({ name, sqm: [low, high], bedrooms, weight });

const SINGLE_LAYOUTS = [
  layout("1R", 15, 25, 0, 0.17),
  layout("1K", 19, 28, 0, 0.47),
  layout("1DK", 26, 36, 0, 0.13),
  layout("1LDK", 33, 54, 1, 0.23),
];
const FAMILY_LAYOUTS = [
  layout("2K", 28, 42, 2, 0.14),
  layout("2DK", 37, 52, 2, 0.24),
  layout("2LDK", 50, 74, 2, 0.34),
  layout("3LDK", 62, 92, 3, 0.24),
  layout("4LDK", 82, 112, 4, 0.04),
];

// Most newer 2K flats reach the second bedroom through the first.
function walkThroughOdds(name: string, yearBuilt: number): number {
  if (name === "2K") return yearBuilt >= 2005 ? 0.9 : 0.4;
  return yearBuilt >= 2005 ? 0.2 : 0.3;
}

function bedroomsOf(random: Random, chosen: Layout, yearBuilt: number): Bedroom[] {
  if (chosen.bedrooms === 0) return [];
  const planRead = random.chance(0.55);
  const passage = chosen.bedrooms >= 2 && random.chance(walkThroughOdds(chosen.name, yearBuilt));
  return Array.from({ length: chosen.bedrooms }, (_, index) => ({
    tatami: roundTo(random.between(3, 8), 0.5),
    ownDoor: planRead ? !(passage && index === 1) : null,
  }));
}

export function flatUnit(random: Random, building: Building): UnitDraft {
  const layouts = building.family ? FAMILY_LAYOUTS : SINGLE_LAYOUTS;
  const chosen = random.weighted(layouts.map((item) => [item, item.weight] as const));
  const floor = 1 + random.int(building.floors);
  const facts = roomFacts(random, building);
  if (floor === building.floors && building.floors > 1 && random.chance(0.7))
    facts.top_floor = true;
  else delete facts.top_floor;
  const furnished = random.chance(building.family ? 0.01 : 0.07);
  if (furnished) facts.furnished = true;
  const separate = facts.separate_bath_toilet;
  return {
    label: `${String(floor)}0${String(1 + random.int(8))}`,
    roomType: "unit",
    layout: chosen.name,
    sizeSqm: roundTo(random.between(...chosen.sqm), 0.1),
    floor,
    ownBath: true,
    ownToilet: separate === undefined ? null : true,
    ownKitchen: true,
    furnished: furnished ? true : random.chance(0.5) ? false : null,
    bedrooms: bedroomsOf(random, chosen, building.yearBuilt),
    facts,
  };
}

export function shareRoom(random: Random, building: Building, index: number): UnitDraft {
  const roomType = random.weighted([
    ["private", 0.9],
    ["dorm", 0.06],
    ["shared", 0.04],
  ] as const);
  const facts = roomFacts(random, building);
  delete facts.top_floor;
  const furnished = random.chance(0.9);
  facts.furnished = furnished;
  const floor = 1 + random.int(Math.min(3, building.floors));
  return {
    label: `${String(floor)}${String.fromCharCode(65 + (index % 26))}`,
    roomType,
    layout: null,
    sizeSqm: roomType === "private" ? roundTo(random.between(6, 14), 0.5) : 9,
    floor,
    ownBath: random.chance(0.03),
    ownToilet: random.chance(0.06),
    ownKitchen: random.chance(0.02),
    furnished,
    bedrooms: [],
    facts,
  };
}

// How often an advert states the fee at all.
const STATED: Record<HomeKind, Record<FeeKey, number>> = {
  share_house: {
    common: 0.95,
    utilities: 0.82,
    deposit: 0.9,
    key_money: 0.85,
    agency: 0.85,
    guarantor: 0.55,
    cleaning: 0.6,
    contract: 0.75,
    renewal: 0.45,
  },
  apartment: {
    common: 0.97,
    utilities: 0.04,
    deposit: 0.98,
    key_money: 0.98,
    agency: 0.45,
    guarantor: 0.55,
    cleaning: 0.35,
    contract: 0.25,
    renewal: 0.7,
  },
  house: {
    common: 0.9,
    utilities: 0.04,
    deposit: 0.97,
    key_money: 0.97,
    agency: 0.45,
    guarantor: 0.5,
    cleaning: 0.3,
    contract: 0.2,
    renewal: 0.65,
  },
};

export function drawFees(random: Random, homeType: HomeKind, rentYen: number, at: string): Fees {
  const fees: Fees = { ...UNKNOWN_FEES };
  for (const key of FEE_KEYS) {
    if (!random.chance(STATED[homeType][key])) continue;
    const prior = feePrior(homeType, key);
    if (random.chance(prior.pZero)) {
      fees[key] = { state: "zero", from: "listing", at };
      continue;
    }
    const median = prior.medianYen ?? rentYen * prior.medianRentMonths!;
    const yen = roundTo(median * Math.exp(prior.sigma * random.normal()), 500);
    fees[key] = { state: "known", yen: Math.max(500, yen), from: "listing", at };
  }
  return fees;
}

const monthlyFees = (fees: Fees): number | null => {
  let sum = 0;
  for (const fee of [fees.common, fees.utilities]) {
    if (fee.state === "unknown") return null;
    if (fee.state === "known") sum += fee.yen;
  }
  return sum;
};

// Dearer for a short stay. rentYen is the price of the longest term.
export function rentTermsOf(
  random: Random,
  draft: UnitDraft,
  homeType: HomeKind,
  rentYen: number,
  fees: Fees,
): RentTerm[] {
  const odds = homeType === "share_house" ? 0.3 : draft.furnished ? 0.6 : 0;
  if (!random.chance(odds)) return [];
  const step = roundTo(clamp(rentYen * 0.07, 3000, 15_000), 1000);
  const monthlyFeesYen = monthlyFees(fees);
  const term = (fromMonths: number, toMonths: number | null, extra: number): RentTerm => ({
    fromMonths,
    toMonths,
    rentYen: rentYen + extra,
    monthlyFeesYen,
  });
  return [term(1, 2, 2 * step), term(3, 5, step), term(6, null, 0)];
}

export type Contract = Pick<RoomRecord, "minMonths" | "maxMonths" | "termMonths">;

export function contractOf(
  random: Random,
  draft: UnitDraft,
  homeType: HomeKind,
  hasTerms: boolean,
): Contract {
  if (homeType === "share_house") {
    const minMonths = hasTerms
      ? 1
      : random.weighted([
          [1, 0.3],
          [3, 0.35],
          [6, 0.27],
          [12, 0.08],
        ] as const);
    return { minMonths, maxMonths: null, termMonths: random.pick([6, 12, null]) };
  }
  if (draft.furnished && (hasTerms || draft.facts.monthly_ok))
    return { minMonths: 1, maxMonths: null, termMonths: null };
  if (random.chance(0.07)) {
    draft.facts.fixed_term = true;
    return { minMonths: null, maxMonths: 24, termMonths: 24 };
  }
  const minMonths = random.weighted([
    [null, 0.35],
    [12, 0.4],
    [24, 0.25],
  ] as const);
  return { minMonths, maxMonths: null, termMonths: random.chance(0.85) ? 24 : null };
}

export interface Opening {
  status: RoomStatus;
  availableFrom: string | null;
}

export const shiftDay = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

export function openingOf(random: Random, homeType: HomeKind, today: string): Opening {
  const share = homeType === "share_house";
  const state = random.weighted(
    share
      ? ([
          ["closed", 0.84],
          ["now", 0.09],
          ["dated", 0.07],
        ] as const)
      : ([
          ["closed", 0.04],
          ["unknown", 0.02],
          ["now", 0.66],
          ["dated", 0.28],
        ] as const),
  );
  if (state === "closed" || state === "unknown") return { status: state, availableFrom: null };
  if (state === "dated")
    return { status: "open", availableFrom: shiftDay(today, 1 + random.int(100)) };
  if (random.chance(0.7)) return { status: "open", availableFrom: null };
  // A few adverts still carry a date more than a year old.
  const age = random.chance(0.15) ? 370 + random.int(200) : 1 + random.int(30);
  return { status: "open", availableFrom: shiftDay(today, -age) };
}
