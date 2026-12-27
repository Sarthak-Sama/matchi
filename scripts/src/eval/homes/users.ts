// The invented city and the invented people who look for a home in it. What a person really wants
// is written here in its own way, not taken from the engine, so the engine can be wrong about it.
import {
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  SYNTHETIC_PARAMS,
  buildCatalog,
  createEngine,
  syntheticAreas,
} from "@tokyo/shared";
import type {
  AnchorTimes,
  AreaFeatures,
  Engine,
  Evidence,
  FactKey,
  HomeCatalog,
  HomeInventory,
  HouseRecord,
  ModelParams,
  Profile,
  RoomRecord,
  StyleRef,
  TasteSpace,
  Wish,
} from "@tokyo/shared";

import type { Ranking } from "../../../../shared/dist/engine/homes/recommend.js";
import type { HomeSearchInput } from "../../../../shared/dist/engine/homes/screen.js";
import { FEE_PRIORS, SAMPLE_TODAY, makeSampleHomes } from "../../homes/sample/index.js";
import { clamp, createRandom, roundTo, type Random } from "../../homes/sample/random.js";
import { mean, quantile } from "../../lib/stats.js";
import { withUrbanTradeoff } from "../simulate/datasets.js";
import { generateUsers } from "../simulate/users.js";
import { bedroomCount, knownMonthlyYen } from "./requests.js";
import type { Stored } from "./request-checks.js";

export const NOW = Date.parse(`${SAMPLE_TODAY}T06:00:00Z`);
const CENTRE = { lat: 35.68, lon: 139.75 };
const PARAMS: ModelParams = { ...SYNTHETIC_PARAMS, betaShare: undefined, tauShare: undefined };

export interface City {
  areas: AreaFeatures[];
  stored: Stored;
  catalog: HomeCatalog;
  space: TasteSpace;
  // One-way minutes by train from each station (one per area) to a destination.
  ride(area: number, destination: number): number;
  minutes(house: HouseRecord, destination: number): number;
}

const kilometres = (aLat: number, aLon: number, bLat: number, bLon: number): number =>
  Math.hypot((aLat - bLat) * 111, (aLon - bLon) * 90.4);

// Dear, busy areas in the middle and calm, cheap ones outside, as in Tokyo.
function cityAreas(random: Random, count: number, seed: number): AreaFeatures[] {
  return withUrbanTradeoff(syntheticAreas(count, seed), seed + 1).map((area) => {
    const urban = (area.rent_per_sqm_yen! - 2000) / 3500;
    const radius = Math.max(0.3, 14 * (1 - urban) + 1.5 * random.normal());
    const angle = 2 * Math.PI * random.next();
    return {
      ...area,
      lat: CENTRE.lat + (radius * Math.sin(angle)) / 111,
      lon: CENTRE.lon + (radius * Math.cos(angle)) / 90.4,
      nearest_station_walk_min: 3 + random.int(10),
    };
  });
}

export interface CitySize {
  houses: number;
  areas: number;
  seed: number;
}

const DESTINATIONS = 6;

export type TakePhotos = (stored: Stored, random: Random) => TasteSpace;

export function makeCity(size: CitySize, takePhotos: TakePhotos = roughPhotos): City {
  const random = createRandom(size.seed + 77);
  const areas = cityAreas(random, size.areas, size.seed);
  const stationOf = areas.map((area) => ({
    stationGroupId: `st-${area.locality_id}`,
    lat: area.lat! + 0.003 * random.normal(),
    lon: area.lon! + 0.003 * random.normal(),
  }));
  const areaOf = new Map(stationOf.map((station, a) => [station.stationGroupId, a]));
  const sample = makeSampleHomes({
    seed: size.seed,
    houses: size.houses,
    localities: areas.map((area) => ({
      localityId: area.locality_id,
      lat: area.lat!,
      lon: area.lon!,
      priceLevel: area.rent_per_sqm_yen! * random.lognormal(0, 0.15),
      population: 500 + random.int(3000),
    })),
    stations: stationOf,
  });
  const stored: Stored = { ...sample, feePriors: [...FEE_PRIORS] };
  const space = takePhotos(stored, random);
  const destinations = Array.from({ length: DESTINATIONS }, () => ({
    lat: CENTRE.lat + 0.025 * random.normal(),
    lon: CENTRE.lon + 0.03 * random.normal(),
  }));
  const rides = destinations.map(({ lat, lon }) =>
    stationOf.map((station) =>
      Math.max(2, 5 + 2.4 * kilometres(station.lat, station.lon, lat, lon) + 4 * random.normal()),
    ),
  );
  const ride = (area: number, destination: number): number => rides[destination]![area]!;
  return {
    areas,
    stored,
    space,
    catalog: buildCatalog({ ...stored, localityIds: areas.map((area) => area.locality_id) }),
    ride,
    minutes: (house, destination) =>
      Math.min(
        ...house.access.map(
          (a) => a.walkMinutes + ride(areaOf.get(a.stationGroupId)!, destination),
        ),
      ),
  };
}

const WORDS = ["modern", "character", "warm wood"] as const;

function covarianceOf(rows: readonly (readonly number[])[]): number[] {
  const side = rows[0]!.length;
  const centre = Array.from({ length: side }, (_, k) => mean(rows.map((row) => row[k]!)));
  const out = new Array<number>(side * side).fill(0);
  for (const row of rows) {
    for (let r = 0; r < side; r++) {
      for (let c = 0; c < side; c++) {
        out[r * side + c]! += ((row[r]! - centre[r]!) * (row[c]! - centre[c]!)) / rows.length;
      }
    }
  }
  return out;
}

const photographed = ({ houses, rooms }: Stored): (HouseRecord | RoomRecord)[] =>
  [...houses, ...rooms].filter((home) => home.style !== null);

const REFERENCE_HOMES = 400;

// The sample's own twelve style numbers, with words that follow three directions in them. Enough
// where only the engine's own view of taste matters.
export function roughPhotos(stored: Stored, random: Random): TasteSpace {
  const homes = photographed(stored);
  const dims = homes[0]!.style!.length;
  const directions = WORDS.map(() => Array.from({ length: dims }, () => random.normal()));
  const raw = (style: readonly number[], d: readonly number[]): number =>
    style.reduce((sum, value, k) => sum + value * d[k]!, 0);
  const reference = homes.slice(0, REFERENCE_HOMES).map((home) => home.style!);
  const scales = directions.map((d) => {
    const scores = reference.map((style) => raw(style, d));
    const middle = mean(scores);
    return { middle, sd: Math.sqrt(mean(scores.map((s) => (s - middle) ** 2))) };
  });
  const scoresOf = (style: readonly number[]): number[] =>
    directions.map((d, w) => (raw(style, d) - scales[w]!.middle) / scales[w]!.sd);
  for (const home of homes) home.wordScores = scoresOf(home.style!);
  return {
    spaceId: "sample",
    dims,
    words: WORDS,
    covariance: covarianceOf(reference.map((style) => [...style, ...scoresOf(style)])),
  };
}

export const KINDS = [
  "share house, alone",
  "flat, alone",
  "anything, alone",
  "no destination",
  "couple",
  "family",
  "two friends, a room each",
] as const;
export type Kind = (typeof KINDS)[number];

export interface Seeker {
  kind: Kind;
  profile: Profile;
  budgetYen: number;
  // How dear the budget is among homes that suit this kind: 0 the cheapest, 1 the dearest.
  budgetRank: number;
  destinations: number[];
}

const FLATS = ["apartment", "house"] as const;
const WISHES: readonly FactKey[] = [
  "separate_bath_toilet",
  "balcony",
  "auto_lock",
  "lift",
  "delivery_box",
  "free_internet",
  "south_facing",
  "indoor_washer",
  "bicycle_parking",
];

const marketCache = new WeakMap<City, Map<Kind, number[]>>();

// What homes that suit this kind cost each payer a month, cheapest first.
export function marketFor(city: City, kind: Kind): number[] {
  let kinds = marketCache.get(city);
  if (!kinds) marketCache.set(city, (kinds = new Map()));
  let prices = kinds.get(kind);
  if (prices) return prices;
  const houses = new Map(city.stored.houses.map((house) => [house.houseId, house]));
  prices = [];
  for (const room of city.stored.rooms) {
    if (room.status !== "open") continue;
    const isShare = houses.get(room.houseId)!.homeType === "share_house";
    const bedrooms = bedroomCount(room);
    const price = knownMonthlyYen(room, 12);
    const isSingle = isShare ? room.roomType === "private" : bedrooms === 1;
    if (kind === "share house, alone" && isShare && isSingle) prices.push(price);
    if ((kind === "flat, alone" || kind === "no destination") && !isShare && isSingle)
      prices.push(price);
    if (kind === "anything, alone" && isSingle) prices.push(price);
    if (kind === "couple" && !isShare && bedrooms <= 2 && room.sizeSqm! >= 25) prices.push(price);
    if (kind === "family" && !isShare && bedrooms >= 2 && room.sizeSqm! >= 45) prices.push(price);
    if (kind === "two friends, a room each") {
      if (isShare && isSingle) prices.push(price);
      if (!isShare && bedrooms === 2) prices.push(price / 2);
    }
  }
  prices.sort((a, b) => a - b);
  kinds.set(kind, prices);
  return prices;
}

function wishesOf(random: Random): Wish[] {
  const count = random.int(4);
  const facts = new Set(Array.from({ length: count }, () => random.pick(WISHES)));
  return [...facts].map((fact) => ({ fact, strength: random.chance(0.2) ? "must" : "want" }));
}

function homeWants(random: Random, kind: Kind): NonNullable<Profile["home"]> {
  const wishes = wishesOf(random);
  const stayMonths = random.pick([6, 12, 24, 24]);
  const base = { types: [...FLATS], wishes, stayMonths };
  switch (kind) {
    case "share house, alone":
      return { types: ["share_house"], wishes: [], stayMonths: random.pick([3, 6, 12]) };
    case "flat, alone":
    case "no destination":
      return base;
    case "anything, alone":
      return { ...base, types: [] };
    case "couple":
      return {
        ...base,
        wishes: [...wishes, { fact: "size_sqm", strength: "must", min: 25 }],
        party: { people: 2, ownDoors: false, moneyIs: "total", maxGapDays: 45 },
      };
    case "family":
      return {
        ...base,
        wishes: [...wishes, { fact: "size_sqm", strength: "must", min: 45 }],
        party: { people: 4, bedrooms: 2, ownDoors: false, moneyIs: "total", maxGapDays: 45 },
      };
    case "two friends, a room each":
      return {
        ...base,
        types: [],
        wishes: wishes.filter((wish) => wish.strength !== "must"),
        party: { people: 2, ownDoors: true, moneyIs: "each", maxGapDays: 45 },
      };
  }
}

// `between` limits the budget to a part of the market: people who ask know roughly what homes cost.
export function drawSeeker(
  random: Random,
  city: City,
  kind: Kind,
  between: readonly [number, number] = [0.25, 0.85],
): Seeker {
  const budgetRank = random.between(...between);
  const budgetYen = roundTo(quantile(marketFor(city, kind), budgetRank), 1000);
  const count =
    kind === "no destination" ? 0 : 1 + Number(kind.startsWith("two") || kind === "couple");
  const destinations = Array.from({ length: count }, () => random.int(DESTINATIONS));
  const cap = { value: 35 + 5 * random.int(6), firm: random.chance(0.6) };
  return {
    kind,
    budgetYen,
    budgetRank,
    destinations,
    profile: {
      anchors: destinations.map((destination, m) => ({
        id: `a${String(m + 1)}`,
        label: `Destination ${String(destination)}`,
        tripsPerWeek: 2 + random.int(4),
        period: "peak" as const,
        cap,
        person: m + 1,
      })),
      budget: { value: budgetYen, firm: true },
      enoughMultipliers: {},
      home: homeWants(random, kind),
    },
  };
}

export function inventoryFor(city: City, seeker: Seeker): HomeInventory {
  const minutes = Object.fromEntries(
    seeker.destinations.map((destination, m) => [
      `a${String(m + 1)}`,
      Float32Array.from(city.stored.houses, (house) => city.minutes(house, destination)),
    ]),
  );
  return { parts: [{ catalog: city.catalog, minutes }], now: NOW };
}

// Door to door minutes from every area to each destination.
export const timesFor = (city: City, seeker: Seeker): AnchorTimes =>
  Object.fromEntries(
    seeker.destinations.map((destination, m) => [
      `a${String(m + 1)}`,
      city.areas.map((area, a) => area.nearest_station_walk_min! + city.ride(a, destination)),
    ]),
  );

export function engineFor(city: City, seeker: Seeker, seed: number, seesTaste = true): Engine {
  const engine = createEngine(city.areas, PARAMS, seed);
  engine.setProfile(seeker.profile, timesFor(city, seeker));
  if (seesTaste) engine.setTasteSpace(city.space);
  return engine;
}

// The engine keeps its belief and its full order to itself; the measurements need both.
type Inside = { built(): Pick<HomeSearchInput, "belief" | "ctx"> };
export const beliefIn = (engine: Engine): Pick<HomeSearchInput, "belief" | "ctx"> =>
  (engine as unknown as Inside).built();
export const rankingIn = (engine: Engine, inventory: HomeInventory): Ranking =>
  (engine.homes(inventory) as unknown as { ranking(): Ranking }).ranking();

const PHOTO_NUMBERS = 768;
const STYLE_NUMBERS = 12;
const HIDDEN_STYLES = 40;
const PHOTO_GRAIN = 0.04;
const WORD_GRAIN = 0.6;
// Which hidden styles each word is about: newness, upkeep, then styles without a name.
const WORD_STYLES = [
  [1, 0.3],
  [0, 0, 0.8, 0.6],
  [0, 0, -0.4, 0, 0.9],
];

export interface PhotoCity extends City {
  // Every home's photo in the full numbers, middle taken out, by lookKey. Also of homes whose
  // advert has no photo: the person sees those on a visit, the engine never does.
  photos: Map<string, Float32Array>;
  reference: Float32Array[];
  // The same photos as the engine sees them.
  referenceLooks: StyleRef[];
  // How well kept a home really is.
  kept: Map<string, number>;
}

// A share house is photographed as a whole, a flat by itself. Two adverts show the same flat.
const lookKey = (house: HouseRecord, room: RoomRecord): string =>
  house.homeType === "share_house" ? `h${house.houseId}` : `r${room.twinOf ?? room.roomId}`;

export const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += a[k]! * b[k]!;
  return sum;
};

export function unit(values: Float32Array): Float32Array {
  const length = Math.sqrt(dot(values, values)) || 1;
  return values.map((value) => value / length);
}

const noiseVector = (random: Random, sd: number): Float32Array =>
  Float32Array.from({ length: PHOTO_NUMBERS }, () => sd * random.normal());

// The directions in which photos differ most, by repeated multiplication.
export function mainDirections(
  random: Random,
  photos: readonly Float32Array[],
  count: number,
  rounds: number,
): Float32Array[] {
  let directions = Array.from({ length: count }, () => unit(noiseVector(random, 1)));
  for (let round = 0; round < rounds; round++) {
    const next: Float32Array[] = [];
    for (const direction of directions) {
      const pulled = new Float32Array(PHOTO_NUMBERS);
      for (const photo of photos) {
        const along = dot(photo, direction);
        for (let k = 0; k < PHOTO_NUMBERS; k++) pulled[k]! += along * photo[k]!;
      }
      for (const done of next) {
        const along = dot(pulled, done);
        for (let k = 0; k < PHOTO_NUMBERS; k++) pulled[k]! -= along * done[k]!;
      }
      next.push(unit(pulled));
    }
    directions = next;
  }
  return directions;
}

// Photos of 768 numbers with many hidden styles in them. The engine gets the twelve main ones and
// the word scores, only for homes whose advert has a photo; that is all it ever sees of a look.
export function makePhotoCity(size: CitySize): PhotoCity {
  const photos = new Map<string, Float32Array>();
  const kept = new Map<string, number>();
  let reference: Float32Array[] = [];
  let referenceLooks: StyleRef[] = [];
  const city = makeCity(size, (stored, random) => {
    const styles = Array.from({ length: HIDDEN_STYLES }, () => unit(noiseVector(random, 1)));
    const houses = new Map(stored.houses.map((house) => [house.houseId, house]));
    const shown: { record: HouseRecord | RoomRecord; key: string }[] = [];
    for (const room of stored.rooms) {
      const house = houses.get(room.houseId)!;
      const key = lookKey(house, room);
      const record = house.homeType === "share_house" ? house : room;
      if (record.style !== null) shown.push({ record, key });
      if (photos.has(key)) continue;
      const newness = clamp((house.yearBuilt! - 1975) / 50, 0, 1) - 0.5;
      const read = record.condition;
      const upkeep = read === null ? random.normal() : (read - 0.5 - 0.4 * newness) / 0.15;
      kept.set(key, clamp(0.5 + 0.4 * newness + 0.15 * upkeep, 0, 1));
      const photo = noiseVector(random, PHOTO_GRAIN);
      styles.forEach((style, s) => {
        const known = [2 * newness, upkeep][s] ?? random.normal();
        const amount = known / Math.sqrt(s + 1);
        for (let k = 0; k < PHOTO_NUMBERS; k++) photo[k]! += amount * style[k]!;
      });
      photos.set(key, photo);
    }
    const keys = [...new Set(shown.map(({ key }) => key))].slice(0, REFERENCE_HOMES);
    const middle = new Float32Array(PHOTO_NUMBERS);
    for (const key of keys) {
      photos.get(key)!.forEach((value, k) => (middle[k]! += value / keys.length));
    }
    for (const photo of photos.values()) {
      for (let k = 0; k < PHOTO_NUMBERS; k++) photo[k]! -= middle[k]!;
    }
    reference = keys.map((key) => photos.get(key)!);
    const directions = mainDirections(random, reference, STYLE_NUMBERS, 12);
    const spread = mean(directions.map((d) => mean(reference.map((photo) => dot(photo, d) ** 2))));
    const words = WORD_STYLES.map((amounts) => {
      const text = unit(noiseVector(random, 1)).map((value) => WORD_GRAIN * value);
      amounts.forEach((amount, s) => {
        for (let k = 0; k < PHOTO_NUMBERS; k++) text[k]! += amount * styles[s]![k]!;
      });
      const sd = Math.sqrt(mean(reference.map((photo) => dot(photo, text) ** 2)));
      return text.map((value) => value / sd);
    });
    const styleOf = (photo: Float32Array): number[] =>
      directions.map((d) => dot(photo, d) / Math.sqrt(spread));
    const scoresOf = (photo: Float32Array): number[] => words.map((word) => dot(photo, word));
    for (const { record, key } of shown) {
      record.style = styleOf(photos.get(key)!);
      record.wordScores = scoresOf(photos.get(key)!);
    }
    referenceLooks = reference.map((photo, i) => ({
      photo: `reference-${String(i)}`,
      z: styleOf(photo),
      words: scoresOf(photo),
    }));
    return {
      spaceId: "photos",
      dims: STYLE_NUMBERS,
      words: WORDS,
      covariance: covarianceOf(referenceLooks.map(({ z, words: scores }) => [...z, ...scores])),
    };
  });
  return { ...city, photos, reference, referenceLooks, kept };
}

// What people are like, kept apart from what the engine assumes of them: never import its numbers
// here, or the check would agree with itself. All as shares of the budget.
//
// Size and age are what Tokyo's market asked for them on Dec 27, 2026, by comparing the rents of
// 8,000 real rooms that differ in little else. People differ, but on average they value what they
// pay for.
const SIZE_WORTH: readonly (readonly [sqmEach: number, share: number])[] = [
  [5, 0],
  [7, 0.12],
  [10, 0.17],
  [15, 0.27],
  [20, 0.41],
  [25, 0.5],
  [30, 0.54],
  [40, 0.69],
  [60, 0.82],
];
// From the worst kept to the best. Fifty years of age are 0.4 of that, and 0.3 of the rent.
const CONDITION_WORTH = 0.75;
// The rest has no market price to go by: guesses.
const HOME_WANTS = {
  size: 1,
  condition: CONDITION_WORTH,
  looks: 0.14,
  ownBath: 0.085,
  shared: 0.055,
  wishes: 0.07,
};
const WANTS_SPREAD = 0.6;
// Renters under 30 paid 99-106% of the rent they had planned (at home, 2023, 2,013 people), so a
// yen left under the budget is worth little to most. With this much they pay as near to it as the
// invented city lets them.
const MOST_THRIFT = 0.15;
type HomeWant = keyof typeof HOME_WANTS;
const USUAL_BUDGET_YEN = 84_000;
const LOVED_PHOTOS = 3;
const SAYS_A_WORD = 0.6;
// How much of what nobody can see in an advert the price already knows about.
const PRICE_KNOWS = 0.5;
const GONE_SHARE = 0.25;
const MINUTES_OFF = 3;

// What homes are worth to someone, apart from which looks they love.
interface Wants {
  seed: number;
  theta: readonly number[];
  yenFor: Record<HomeWant, number>;
  // What a yen left under the budget is worth.
  saving: number;
}

export interface Person extends Wants {
  seeker: Seeker;
  // For each reference photo and home: closeness to the photos they love.
  closeness(photo: Float32Array): number;
  closest: number[];
  favourites: readonly Float32Array[];
  // What they manage to say about style, if anything.
  word: { word: string; sign: 1 | -1 } | null;
}

function drawWants(random: Random, seeker: Seeker, seed: number): Wants {
  const { theta } = generateUsers(1, seed)[0]!;
  const richer = seeker.budgetYen / USUAL_BUDGET_YEN;
  // Its average is 1, so a crowd values size and age at their market price.
  const keenness = (): number => random.lognormal(-(WANTS_SPREAD ** 2) / 2, WANTS_SPREAD);
  return {
    seed,
    theta: theta.map((value, k) =>
      k === GAMMA_INDEX || k > FEATURE_OFFSET + FEATURE_KEYS.length ? value : value * richer,
    ),
    yenFor: Object.fromEntries(
      Object.entries(HOME_WANTS).map(([want, share]) => [
        want,
        seeker.budgetYen * share * keenness(),
      ]),
    ) as Person["yenFor"],
    saving: random.between(0, MOST_THRIFT),
  };
}

// Others who would have asked for the same, said the same and tapped the same. The first answer is
// the same for all of them, so judging it by many takes the luck out of who happened to ask.
export function alikeInTaste(person: Person, count: number): Person[] {
  const random = createRandom((person.seed ^ 0x2f6b1a37) >>> 0);
  return Array.from({ length: count }, () => ({
    ...person,
    ...drawWants(random, person.seeker, random.int(2 ** 30)),
  }));
}

export function drawPerson(random: Random, city: PhotoCity, seeker: Seeker): Person {
  const seed = random.int(2 ** 30);
  const first = random.pick(city.reference);
  const loved = [...city.reference]
    .map((photo) => ({ photo, close: dot(unit(photo), unit(first)) }))
    .sort((a, b) => b.close - a.close)
    .slice(0, city.reference.length / 10)
    .map(({ photo }) => unit(photo));
  const favourites = [
    loved[0]!,
    ...Array.from({ length: LOVED_PHOTOS - 1 }, () => random.pick(loved)),
  ];
  const closeness = (photo: Float32Array): number => {
    const own = unit(photo);
    return Math.max(...favourites.map((favourite) => dot(own, favourite)));
  };
  return {
    seeker,
    ...drawWants(random, seeker, seed),
    favourites,
    closeness,
    closest: city.reference.map(closeness).sort((a, b) => a - b),
    word: random.chance(SAYS_A_WORD) ? wordFor(city, favourites) : null,
  };
}

// The word that fits the photos they love best, if any clearly does.
function wordFor(city: PhotoCity, favourites: readonly Float32Array[]): Person["word"] {
  const homes = [...city.stored.houses, ...city.stored.rooms].filter((h) => h.style !== null);
  const near = homes
    .slice(0, REFERENCE_HOMES)
    .map((home) => {
      const photo =
        "homeType" in home
          ? city.photos.get(`h${home.houseId}`)
          : city.photos.get(`r${home.twinOf ?? home.roomId}`);
      return { home, close: photo ? Math.max(...favourites.map((f) => dot(unit(photo), f))) : -1 };
    })
    .sort((a, b) => b.close - a.close)
    .slice(0, 5);
  const scores = WORDS.map((_, w) => mean(near.map(({ home }) => home.wordScores![w]!)));
  const strongest = scores.reduce(
    (top, s, w) => (Math.abs(s) > Math.abs(scores[top]!) ? w : top),
    0,
  );
  const score = scores[strongest]!;
  return Math.abs(score) < 0.5 ? null : { word: WORDS[strongest]!, sign: score > 0 ? 1 : -1 };
}

// How many of the photos they would like less than this one: 0 none, 1 all.
const likingOf = (person: Person, photo: Float32Array): number =>
  shareBelow(person.closest, person.closeness(photo));

// How often what they said puts the photo they like better first. Null when they said nothing.
export function wordFit(person: Person, city: PhotoCity): number | null {
  if (!person.word) return null;
  const { word, sign } = person.word;
  const column = WORDS.findIndex((known) => known === word);
  const liking = city.reference.map((photo) => person.closeness(photo));
  const said = city.referenceLooks.map(({ words }) => sign * words[column]!);
  let right = 0;
  let pairs = 0;
  for (let a = 0; a < said.length; a++) {
    for (let b = 0; b < a; b++) {
      if (liking[a] === liking[b]) continue;
      pairs++;
      if (liking[a]! > liking[b]! === said[a]! > said[b]!) right++;
    }
  }
  return right / pairs;
}

const GRID_PHOTOS = 12;
// A guess: how often a tap says nothing about taste.
const TAP_SLIP = 0.1;

const distance = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, value, k) => sum + (value - b[k]!) ** 2, 0);

// Pictures far from each other, without the oddest tenth, as the app chooses them. None is one of
// the photos their taste is made of, so nobody hands the engine the answer.
function gridFor(person: Person, city: PhotoCity, random: Random): number[] {
  const loved = new Set(person.favourites.map((photo) => photo.join()));
  const look = (i: number): readonly number[] => city.referenceLooks[i]!.z;
  const middle = city.referenceLooks[0]!.z.map(() => 0);
  const ordinary = city.reference
    .flatMap((photo, i) => (loved.has(unit(photo).join()) ? [] : [i]))
    .sort((a, b) => distance(look(a), middle) - distance(look(b), middle))
    .slice(0, Math.ceil(0.9 * city.reference.length));
  const taken = [random.pick(ordinary)];
  while (taken.length < GRID_PHOTOS) {
    const gap = (i: number): number => Math.min(...taken.map((t) => distance(look(i), look(t))));
    taken.push(
      ordinary.map((i) => ({ i, far: gap(i) })).reduce((a, b) => (b.far > a.far ? b : a)).i,
    );
  }
  return taken;
}

// They tap the photos they like best out of twelve.
export function tapPhotos(
  person: Person,
  city: PhotoCity,
  taps: number,
  glanceSd: number,
): Extract<Evidence, { type: "pick_style" }> {
  const random = createRandom((person.seed ^ 0x51ed270b) >>> 0);
  const shown = gridFor(person, city, random)
    .map((i) => {
      const seen = likingOf(person, city.reference[i]!) + glanceSd * random.normal();
      return {
        look: city.referenceLooks[i]!,
        seen: random.chance(TAP_SLIP) ? random.next() : seen,
      };
    })
    .sort((a, b) => b.seen - a.seen)
    .map(({ look }) => look);
  return {
    type: "pick_style",
    space: city.space.spaceId,
    chosen: shown.slice(0, taps),
    rejected: shown.slice(taps),
    strength: "normal",
    source: "tap",
  };
}

function shareBelow(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! < value) low = mid + 1;
    else high = mid;
  }
  return low / sorted.length;
}

function sizeWorth(sqm: number): number {
  const next = SIZE_WORTH.findIndex(([size]) => size > sqm);
  if (next < 0) return SIZE_WORTH.at(-1)![1];
  if (next === 0) return 0;
  const [fromSqm, from] = SIZE_WORTH[next - 1]!;
  const [toSqm, to] = SIZE_WORTH[next]!;
  return from + ((to - from) * (sqm - fromSqm)) / (toSqm - fromSqm);
}

const TATAMI_SQM = 1.62;

function sqmEach(seeker: Seeker, house: HouseRecord, room: RoomRecord): number {
  const people = seeker.profile.home?.party?.people ?? 1;
  const sqm = room.sizeSqm!;
  if (house.homeType === "share_house") return sqm;
  if (seeker.profile.home?.party?.ownDoors !== true) return sqm / people;
  const bedrooms = room.bedrooms
    .filter((bedroom) => bedroom.ownDoor !== false)
    .map((bedroom) => bedroom.tatami! * TATAMI_SQM)
    .sort((a, b) => b - a);
  return bedrooms[people - 1] ?? 0.35 * sqm;
}

export interface Worth {
  // Per unit of the ranking, in yen a month. What the person thinks after reading every advert,
  // seeing every photo and visiting; then what they really get, once fees and vacancy are settled.
  seen: Float64Array;
  real: Float64Array;
  // How many reference photos they would like less than the home: 0 none, 1 all.
  liking: Float64Array;
}

// What every home that fits is worth to this person. Prices, hours and which rooms go together are
// read from the ranking, because they are facts; what those facts are worth is decided here.
export function worthOf(
  person: Person,
  city: PhotoCity,
  ranking: Ranking,
  unseenShare: number,
): Worth {
  const { scene } = ranking;
  const { units, search, screened } = scene;
  const { catalog, travel, ctx } = search;
  const { seeker, theta, yenFor } = person;
  const budget = seeker.budgetYen;
  const wishes = seeker.profile.home?.wishes?.filter((wish) => wish.strength === "want") ?? [];
  const seen = new Float64Array(units.count);
  const real = new Float64Array(units.count);
  const liking = new Float64Array(units.count);
  const unseen = new Map<number, number>();
  for (let u = 0; u < units.count; u++) {
    const positions = units.group[u] ?? [units.position[u]!];
    const rows = positions.map((p) => screened.rooms[p]!);
    const h = catalog.roomHouse[rows[0]!]!;
    const house = city.stored.houses[h]!;
    const rooms = rows.map((row) => city.stored.rooms[row]!);
    const average = (value: (room: RoomRecord) => number): number => mean(rooms.map(value));

    let yen = person.saving * units.savedYen[u]! - units.onceYen[u]!;
    const perHour = theta[C_T_INDEX]!;
    yen -= perHour * (travel.hours[h]! + theta[GAMMA_INDEX]! * travel.overCap[h]!);
    const walk = Math.min(...house.access.map((stop) => stop.walkMinutes));
    const area = catalogArea(catalog, h);
    FEATURE_KEYS.forEach((key, j) => {
      const amount =
        key === "station_walk" ? Math.min(1, walk / 20) : ctx.sat[area * FEATURE_KEYS.length + j]!;
      yen += theta[FEATURE_OFFSET + j]! * amount;
    });
    const smallest = Math.min(...rooms.map((room) => sqmEach(seeker, house, room)));
    yen += yenFor.size * sizeWorth(smallest);
    yen += yenFor.condition * average((room) => city.kept.get(lookKey(house, room))!);
    liking[u] = average((room) => likingOf(person, city.photos.get(lookKey(house, room))!));
    yen += yenFor.looks * liking[u]!;
    const isShare = house.homeType === "share_house";
    const has = (value: boolean | null): number => Number(value ?? !isShare);
    yen +=
      yenFor.ownBath *
      average((r) => 0.6 * has(r.ownBath) + 0.25 * has(r.ownToilet) + 0.15 * has(r.ownKitchen));
    if (isShare) yen += (yenFor.shared * house.facilities.length) / 10;
    for (const wish of wishes) {
      const met = average((r) => Number(r.facts[wish.fact] ?? house.facts[wish.fact] ?? 0.4));
      yen += (yenFor.wishes * met) / wishes.length;
    }
    const own = createRandom((person.seed ^ Math.imul(h + 1, 0x9e3779b1)) >>> 0);
    let hidden = unseen.get(h);
    if (hidden === undefined) unseen.set(h, (hidden = own.normal()));
    const hasPhoto = isShare ? house.style !== null : rooms[0]!.style !== null;
    const dearer = clamp(units.oddYen[u]! / (hasPhoto ? 0.4 : 1) / (0.15 * budget), -2, 2);
    yen +=
      unseenShare *
      budget *
      (PRICE_KNOWS * dearer + Math.sqrt(1 - PRICE_KNOWS * PRICE_KNOWS) * hidden);
    seen[u] = yen;

    const luck = createRandom((person.seed ^ Math.imul(rows[0]! + 7, 0x85ebca6b)) >>> 0);
    const expected = mean(positions.map((p) => screened.unknownMeanYen[p]!));
    const sd = mean(positions.map((p) => screened.unknownSdYen[p]!));
    const s = expected > 0 ? Math.sqrt(Math.log(1 + (sd / expected) ** 2)) : 0;
    yen -= expected * (Math.exp(s * luck.normal() - (s * s) / 2) - 1);
    const daysOld = (NOW - Date.parse(rooms[0]!.lastSeenAt)) / 86_400_000;
    if (!luck.chance(0.9 * Math.exp(-daysOld / 14))) yen -= GONE_SHARE * budget;
    for (const anchor of seeker.profile.anchors) {
      const hours = (MINUTES_OFF * luck.normal() * anchor.tripsPerWeek * 2 * 52) / 12 / 60;
      yen -= (perHour * hours) / seeker.profile.anchors.length;
    }
    real[u] = yen;
  }
  return { seen, real, liking };
}

const catalogArea = (catalog: Ranking["scene"]["search"]["catalog"], house: number): number =>
  catalog.houses.numbers.locality[house]!;
