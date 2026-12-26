// Requests nobody could have prepared for, made from a commit hash.
import { ProfileSchema } from "@tokyo/shared";
import type { FactKey, HomeKind, HouseRecord, Profile, RoomRecord, Wish } from "@tokyo/shared";

import { createRandom, roundTo, type Random } from "../../homes/sample/random.js";
import { bedroomCount, knownMonthlyYen } from "./requests.js";
import type { RequestCase, StationName } from "./requests.js";

export interface MakeRequestsInput {
  seed: string;
  count?: number;
  // The market a budget is drawn from.
  houses: readonly HouseRecord[];
  rooms: readonly RoomRecord[];
  stations: readonly StationName[];
  today: string;
}

type Relation = "solo" | "couple" | "family" | "friends";
type Where = "destinations" | "places" | "anywhere";

interface Group {
  relation: Relation;
  people: number;
  types: HomeKind[];
}

const FACT_WISHES: readonly FactKey[] = [
  "separate_bath_toilet",
  "washstand",
  "reheating_bath",
  "system_kitchen",
  "two_burners",
  "aircon",
  "wood_floor",
  "balcony",
  "south_facing",
  "corner",
  "indoor_washer",
  "furnished",
  "free_internet",
  "lift",
  "auto_lock",
  "delivery_box",
  "bicycle_parking",
  "car_parking",
  "pets_ok",
  "instruments_ok",
  "office_ok",
  "foreigners_ok",
];

// No fact covers these.
const OPEN_WISHES = [
  "room to keep a surfboard",
  "a window that looks onto trees",
  "a wall long enough for a wide bookshelf",
  "a public bath a short walk away",
  "a dry spot for a cello",
  "a kitchen counter big enough to knead bread",
  "a high ceiling",
  "a place to repot plants",
  "a desk spot where video calls have good light",
  "somewhere to hang climbing gear",
];

function seedOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return hash >>> 0;
}

function groupOf(random: Random): Group {
  const relation = random.weighted([
    ["solo", 0.35],
    ["couple", 0.2],
    ["family", 0.2],
    ["friends", 0.25],
  ] as const);
  const people = {
    solo: 1,
    couple: 2,
    family: 3 + random.int(4),
    friends: 2 + random.int(5),
  }[relation];
  if (relation === "couple" || relation === "family")
    return { relation, people, types: ["apartment", "house"] };
  const types = random.weighted<HomeKind[]>([
    [[], 0.6],
    [["apartment", "house"], 0.25],
    [["share_house"], 0.15],
  ]);
  return { relation, people, types };
}

const bedroomsNeeded = ({ relation, people }: Group): number => {
  if (relation === "friends") return people;
  return relation === "family" ? Math.min(3, people - 1) : 1;
};

// What homes that suit this group cost a month, all together, lowest first.
function market(input: MakeRequestsInput, group: Group): number[] {
  const houses = new Map(input.houses.map((h) => [h.houseId, h]));
  const prices: number[] = [];
  for (const room of input.rooms) {
    const house = houses.get(room.houseId);
    if (!house || room.status !== "open" || room.rentYen === null) continue;
    if (group.types.length > 0 && !group.types.includes(house.homeType)) continue;
    const price = knownMonthlyYen(room, 12);
    if (house.homeType === "share_house") {
      if (group.relation === "solo") prices.push(price);
      if (group.relation === "friends" && room.roomType === "private")
        prices.push(price * group.people);
    } else if (group.relation === "solo" || bedroomCount(room) >= bedroomsNeeded(group)) {
      prices.push(price);
    }
  }
  return prices.sort((a, b) => a - b);
}

function budgetOf(random: Random, prices: readonly number[]): number {
  const price = prices[Math.floor(random.between(0.1, 0.9) * (prices.length - 1))] ?? 150_000;
  return Math.max(5000, roundTo(price, 5000));
}

const busiest = (stations: readonly StationName[], count: number): StationName[] =>
  [...stations]
    .sort((a, b) => b.lines - a.lines || a.stationGroupId.localeCompare(b.stationGroupId))
    .slice(0, count);

function anchorsFor(random: Random, input: MakeRequestsInput, group: Group): Profile["anchors"] {
  const hubs = busiest(input.stations, 60);
  const commuters = group.relation === "friends" ? group.people : 1 + random.int(2);
  return Array.from({ length: Math.min(commuters, group.people) }, (_, i) => {
    const station = random.pick(hubs);
    return {
      id: `a${String(i + 1)}`,
      label: station.nameEn,
      stationId: station.stationGroupId,
      tripsPerWeek: 2 + random.int(4),
      period: "peak" as const,
      cap: { value: 30 + 5 * random.int(7), firm: true },
      person: i + 1,
    };
  });
}

function placesFor(random: Random, input: MakeRequestsInput) {
  const known = busiest(input.stations, 150);
  return Array.from({ length: 1 + random.int(2) }, () => ({
    name: random.pick(known).nameEn,
    maxWalk: random.pick([10, 15, 20]),
  }));
}

function wishesFor(random: Random): { wishes: Wish[]; openWishes: string[] } {
  const total = random.int(7);
  const open = Math.min(total, total >= 3 ? 1 + random.int(2) : random.int(2));
  const facts = new Set<FactKey>();
  while (facts.size < total - open) facts.add(random.pick(FACT_WISHES));
  let musts = random.int(3);
  const wishes = [...facts].map((fact): Wish => {
    const strength =
      musts-- > 0 ? "must" : random.pick(["want", "want", "want_a_lot", "avoid"] as const);
    return { fact, strength };
  });
  const openWishes = new Set<string>();
  while (openWishes.size < open) openWishes.add(random.pick(OPEN_WISHES));
  return { wishes, openWishes: [...openWishes] };
}

function makeCase(random: Random, input: MakeRequestsInput, id: string): RequestCase {
  const group = groupOf(random);
  const where = random.weighted<Where>([
    ["destinations", 0.6],
    ["places", 0.2],
    ["anywhere", 0.2],
  ]);
  const { relation, people, types } = group;
  const own = relation === "friends";
  const each = own && random.chance(0.4);
  const total = budgetOf(random, market(input, group));
  const stayMonths = random.chance(0.65) ? random.pick([3, 6, 12, 24]) : undefined;
  const moveInBy = random.chance(0.25)
    ? new Date(Date.parse(input.today) + (30 + random.int(60)) * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : undefined;
  const party =
    relation === "solo"
      ? undefined
      : {
          people,
          bedrooms: bedroomsNeeded(group),
          ownDoors: own,
          moneyIs: each ? ("each" as const) : ("total" as const),
        };
  return {
    id,
    who: `${relation}, ${where}`,
    profile: ProfileSchema.parse({
      anchors: where === "destinations" ? anchorsFor(random, input, group) : [],
      budget: { value: each ? roundTo(total / people, 1000) : total, firm: true },
      home: {
        types,
        party,
        stayMonths,
        moveInBy,
        places: where === "places" ? placesFor(random, input) : undefined,
        ...wishesFor(random),
      },
    }),
  };
}

export function makeRequests(input: MakeRequestsInput): RequestCase[] {
  const random = createRandom(seedOf(input.seed));
  return Array.from({ length: input.count ?? 24 }, (_, i) =>
    makeCase(random, input, `fresh-${String(i + 1)}`),
  );
}
