// Invented homes for tests, CI and simulation. Pure: the same input gives the same homes.
import type {
  HomeKind,
  HouseRecord,
  PhotoReading,
  RoomRecord,
  SourceRecord,
  StationAccess,
} from "@tokyo/shared";

import { buildingFacts, type Building } from "./facts.js";
import { BUILDING_KINDS, BUILDING_WORDS, FLAT_AGENTS, SHARE_OPERATORS } from "./names.js";
import type { SampleOperator } from "./names.js";
import { clamp, createRandom, roundTo, type Random } from "./random.js";
import {
  contractOf,
  drawFees,
  flatUnit,
  openingOf,
  rentTermsOf,
  shareRoom,
  shiftDay,
  type UnitDraft,
} from "./rooms.js";

export { FEE_PRIORS } from "./fee-priors.js";

export const SAMPLE_TODAY = "2026-12-26";
const STYLE_DIMS = 12;

export interface SampleLocality {
  localityId: string;
  lat: number;
  lon: number;
  // Train minutes to the centre. Estimated from the distance when missing.
  centralMinutes?: number | null;
  // Any positive measure of how dear the area is (land value, rent per m²).
  priceLevel?: number | null;
  population?: number | null;
}

export interface SampleStation {
  stationGroupId: string;
  lat: number;
  lon: number;
}

export interface SampleInput {
  seed: number;
  houses: number;
  localities: readonly SampleLocality[];
  stations: readonly SampleStation[];
  today?: string;
}

export interface SampleHomes {
  houses: HouseRecord[];
  rooms: RoomRecord[];
  sources: SourceRecord[];
}

const HUBS: readonly (readonly [number, number])[] = [
  [35.681, 139.767],
  [35.69, 139.7],
  [35.659, 139.702],
];

const metres = (aLat: number, aLon: number, bLat: number, bLon: number): number =>
  Math.hypot((aLat - bLat) * 111_000, (aLon - bLon) * 90_400);

const walkMinutes = (distance: number): number => Math.max(1, Math.round((distance * 1.25) / 80));

export function centralMinutes(locality: SampleLocality): number {
  if (locality.centralMinutes != null) return locality.centralMinutes;
  const nearest = Math.min(
    ...HUBS.map(([lat, lon]) => metres(locality.lat, locality.lon, lat, lon)),
  );
  return 14 + (2.5 * nearest) / 1000;
}

interface Place {
  locality: SampleLocality;
  central: number;
  // How dear the area is, in standard deviations.
  level: number;
  stations: readonly SampleStation[];
  upTo: number;
}

function standardScores(values: readonly (number | null)[]): number[] {
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return values.map(() => 0);
  const mean = known.reduce((sum, v) => sum + v, 0) / known.length;
  const spread = Math.sqrt(known.reduce((sum, v) => sum + (v - mean) ** 2, 0) / known.length);
  return values.map((v) => (v === null || spread === 0 ? 0 : (v - mean) / spread));
}

// What is left of each value once its straight-line link to the other is taken out.
function independentOf(values: readonly number[], other: readonly number[]): number[] {
  const mean = other.reduce((sum, v) => sum + v, 0) / other.length;
  const centred = other.map((v) => v - mean);
  const square = centred.reduce((sum, v) => sum + v * v, 0);
  const slope = square === 0 ? 0 : centred.reduce((s, v, i) => s + v * values[i]!, 0) / square;
  return standardScores(values.map((v, i) => v - slope * centred[i]!));
}

function preparePlaces(random: Random, input: SampleInput): Place[] {
  const hasPrices = input.localities.some((l) => l.priceLevel);
  const prices = standardScores(
    input.localities.map((l) => {
      if (!hasPrices) return random.normal();
      return l.priceLevel ? Math.log(l.priceLevel) : null;
    }),
  );
  const central = input.localities.map(centralMinutes);
  // Dear areas are central; only the rest of their price is left for commute not to explain.
  const levels = independentOf(prices, central);
  let upTo = 0;
  return input.localities.map((locality, i) => {
    upTo += locality.population == null ? 1000 : Math.max(0, locality.population);
    const stations = input.stations
      .map((s) => [s, metres(locality.lat, locality.lon, s.lat, s.lon)] as const)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 5)
      .map(([station]) => station);
    return { locality, central: central[i]!, level: levels[i]!, stations, upTo };
  });
}

function placeAt(places: readonly Place[], point: number): Place {
  let low = 0;
  let high = places.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (places[mid]!.upTo <= point) low = mid + 1;
    else high = mid;
  }
  return places[low]!;
}

function accessFrom(place: Place, lat: number, lon: number): StationAccess[] {
  const walks = place.stations
    .map((s) => ({
      stationGroupId: s.stationGroupId,
      walkMinutes: walkMinutes(metres(lat, lon, s.lat, s.lon)),
      stated: true,
    }))
    .sort((a, b) => a.walkMinutes - b.walkMinutes);
  return walks.filter((w, i) => i === 0 || w.walkMinutes <= 18).slice(0, 3);
}

// Fixed directions, so homes from different seeds share one style space.
function styleDirections(): [number[], number[]] {
  const random = createRandom(12);
  const direction = () => Array.from({ length: STYLE_DIMS }, () => random.normal() / 2);
  return [direction(), direction()];
}
const [NEW_DIRECTION, CARE_DIRECTION] = styleDirections();

const NO_PHOTOS: PhotoReading = {
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
};

function photosOf(random: Random, yearBuilt: number, care: number): PhotoReading {
  const newness = clamp((yearBuilt - 1975) / 50, 0, 1);
  const style = NEW_DIRECTION.map((d, i) => {
    const value = 2 * (newness - 0.5) * d + care * CARE_DIRECTION[i]! * 0.6 + 0.6 * random.normal();
    return Number(value.toFixed(4));
  });
  const condition = clamp(0.5 + 0.4 * (newness - 0.5) + 0.15 * care, 0.05, 0.95);
  return {
    ...NO_PHOTOS,
    style,
    stylePhotos: 3,
    condition: Number(condition.toFixed(3)),
    conditionSd: Number(random.between(0.06, 0.16).toFixed(3)),
  };
}

interface Draft {
  house: HouseRecord;
  operator: SampleOperator;
  place: Place;
  // Good or poor upkeep: it moves the rent and shows in the photos.
  care: number;
  units: { unit: UnitDraft; signal: number }[];
}

// The part of log rent that size, year, walk and commute explain.
function rentSignal(house: HouseRecord, unit: UnitDraft, central: number): number {
  const age = 2026 - house.yearBuilt!;
  const walk = house.access[0]!.walkMinutes;
  if (house.homeType === "share_house") {
    return (
      Math.log(57_000) +
      0.45 * Math.log(unit.sizeSqm! / 9) -
      0.005 * (age - 22) -
      0.008 * (walk - 8) -
      0.006 * (central - 38)
    );
  }
  return (
    Math.log(94_000) +
    0.82 * Math.log(unit.sizeSqm! / 22) -
    0.009 * (age - 18) -
    0.011 * (walk - 8) -
    0.008 * (central - 38)
  );
}

function draftHouse(random: Random, places: readonly Place[], number: number): Draft {
  const homeType: HomeKind = random.weighted([
    ["share_house", 0.25],
    ["apartment", 0.7],
    ["house", 0.05],
  ] as const);
  const operator = random.pick(homeType === "share_house" ? SHARE_OPERATORS : FLAT_AGENTS);
  const place = placeAt(places, random.next() * places[places.length - 1]!.upTo);
  const lat = place.locality.lat + random.normal() * 0.0015;
  const lon = place.locality.lon + random.normal() * 0.0018;
  const yearBuilt = 2026 - Math.floor(52 * random.next() ** 1.5);
  const family = homeType === "house" || (homeType === "apartment" && random.chance(0.34));
  const floors = homeType === "apartment" ? 2 + Math.floor(12 * random.next() ** 2) : 3;
  const building: Building = { homeType, yearBuilt, floors, family };
  const care = random.normal();
  const [word, wordJa] = random.pick(BUILDING_WORDS);
  const [kind, kindJa] = random.pick(BUILDING_KINDS[homeType]);
  const residents = homeType === "share_house" ? 6 + random.int(19) : null;
  const photos =
    homeType === "share_house" && random.chance(0.85)
      ? photosOf(random, yearBuilt, care)
      : NO_PHOTOS;
  const house: HouseRecord = {
    ...photos,
    houseId: String(number),
    sourceId: operator.sourceId,
    duplicateOf: null,
    operator: operator.name,
    nameJa: `サンプル${wordJa}${kindJa}${String(number)}`,
    nameEn: `Sample ${word} ${kind} ${String(number)}`,
    url: `https://sample.invalid/${operator.sourceId}/${String(number)}`,
    homeType,
    localityId: place.locality.localityId,
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    access: accessFrom(place, lat, lon),
    yearBuilt,
    yearRenovated: yearBuilt < 2000 && random.chance(0.3) ? 2010 + random.int(17) : null,
    residents,
    showers: residents === null ? null : Math.ceil(residents / random.between(4, 10)),
    facilities: residents === null ? [] : facilitiesOf(random),
    facts: buildingFacts(random, building),
    sourceUpdatedOn: null,
    expiresAt: null,
  };
  const units =
    residents ??
    (homeType === "house"
      ? 1
      : random.weighted([
          [1, 0.4],
          [2, 0.3],
          [3, 0.3],
        ]));
  return {
    house,
    operator,
    place,
    care,
    units: Array.from({ length: units }, (_, i) => {
      const unit =
        homeType === "share_house" ? shareRoom(random, building, i) : flatUnit(random, building);
      return { unit, signal: rentSignal(house, unit, place.central) };
    }),
  };
}

const FACILITIES = [
  "lounge",
  "shared kitchen",
  "washing machines",
  "Wi-Fi",
  "bicycle parking",
  "work desks",
  "rooftop",
  "garden",
  "bathtub",
  "storage",
];

const facilitiesOf = (random: Random): string[] => {
  const share = random.between(0.3, 0.8);
  return FACILITIES.filter(() => random.chance(share));
};

// How much of log rent the four explaining numbers leave over, per home type.
function spreadOf(drafts: readonly Draft[]): Record<HomeKind, number> {
  const spread = (type: HomeKind): number => {
    const signals = drafts
      .filter((d) => d.house.homeType === type)
      .flatMap((d) => d.units.map((u) => u.signal));
    const mean = signals.reduce((sum, v) => sum + v, 0) / signals.length;
    return Math.sqrt(signals.reduce((sum, v) => sum + (v - mean) ** 2, 0) / signals.length) || 0;
  };
  return {
    share_house: spread("share_house"),
    apartment: spread("apartment"),
    house: spread("house"),
  };
}

const logistic = (x: number): number => 1 / (1 + Math.exp(-x));

const BAIT_SHARE = 0.008;
const TWIN_SHARE = 0.1;
const DUPLICATE_SHARE = 0.012;

interface Sink {
  random: Random;
  today: string;
  rooms: RoomRecord[];
}

const stamp = (day: string): string => `${day}T03:00:00.000Z`;

function addRoom(sink: Sink, draft: Omit<RoomRecord, "roomId">): RoomRecord {
  const room = { ...draft, roomId: String(sink.rooms.length + 1) };
  sink.rooms.push(room);
  return room;
}

function priceRoom(sink: Sink, draft: Draft, unit: UnitDraft, rentYen: number, bait: boolean) {
  const { random, today } = sink;
  const { house } = draft;
  const share = house.homeType === "share_house";
  const seen = shiftDay(today, -random.int(3));
  const fees = drawFees(random, house.homeType, rentYen, stamp(seen));
  const rentTerms = rentTermsOf(random, unit, house.homeType, rentYen, fees);
  const contract = contractOf(random, unit, house.homeType, rentTerms.length > 0);
  const opening = bait
    ? { status: "open" as const, availableFrom: null }
    : openingOf(random, house.homeType, today);
  if (opening.status === "open" && opening.availableFrom === null && random.chance(0.4))
    unit.facts.move_in_now = true;
  const checked = opening.status === "open" && !bait && random.chance(0.15);
  // A flat is photographed itself; a share house is photographed as a whole.
  const photos =
    !share && random.chance(0.8) ? photosOf(random, house.yearBuilt!, draft.care) : NO_PHOTOS;
  const advertAge = bait || random.chance(0.06) ? 20 + random.int(25) : random.int(9);
  return addRoom(sink, {
    ...unit,
    ...photos,
    ...contract,
    ...opening,
    houseId: house.houseId,
    rentYen,
    fees,
    rentTerms,
    previewUrl: null,
    advertiser: share ? house.operator : draft.operator.name,
    advertUpdatedOn: share ? null : shiftDay(today, -advertAge),
    twinOf: null,
    baitRisk: Number(
      logistic(-3 + (bait ? 6.5 : advertAge > 14 ? 1 : 0) - (share ? 1.5 : 0)).toFixed(3),
    ),
    firstSeenAt: stamp(shiftDay(seen, -random.int(90))),
    lastSeenAt: stamp(seen),
    checkedAt: checked ? stamp(seen) : null,
    checkResult: checked ? "open" : null,
    reportedGoneAt: null,
  });
}

// The same flat advertised by another agent, on other terms.
function addTwin(sink: Sink, original: RoomRecord): void {
  const { random } = sink;
  const rentYen = original.rentYen! - (random.chance(0.25) ? random.pick([5000, 10_000]) : 0);
  const others = FLAT_AGENTS.filter((agent) => agent.name !== original.advertiser);
  addRoom(sink, {
    ...original,
    rentYen,
    fees: drawFees(random, "apartment", rentYen, original.lastSeenAt),
    rentTerms: [],
    advertiser: random.pick(others).name,
    advertUpdatedOn: shiftDay(sink.today, -random.int(12)),
    twinOf: original.roomId,
    checkedAt: null,
    checkResult: null,
  });
}

function priceHouse(sink: Sink, draft: Draft, spread: number): void {
  const { random } = sink;
  const flat = draft.house.homeType !== "share_house";
  const building = random.normal();
  for (const { unit, signal } of draft.units) {
    // Area, upkeep and everything else weigh together about as much as the signal.
    const rest = 0.5 * draft.place.level + 0.4 * building + 0.35 * draft.care;
    const unexplained = spread * (rest + 0.65 * random.normal());
    const bait = flat && random.chance(BAIT_SHARE);
    const usual = Math.exp(signal + unexplained);
    const rentYen = Math.max(30_000, roundTo(bait ? usual * 0.62 : usual, 1000));
    const room = priceRoom(sink, draft, unit, rentYen, bait);
    if (bait) {
      room.floor = null;
      addTwin(sink, room);
      addTwin(sink, room);
    } else if (flat && room.status === "open" && random.chance(TWIN_SHARE)) {
      addTwin(sink, room);
    }
  }
}

// One building listed by a second agent under its own number.
function addDuplicate(sink: Sink, original: HouseRecord, number: number): HouseRecord {
  const { random } = sink;
  const agent = random.pick(FLAT_AGENTS.filter((a) => a.sourceId !== original.sourceId));
  const houseId = String(number);
  for (const room of sink.rooms.filter((r) => r.houseId === original.houseId && !r.twinOf)) {
    addRoom(sink, {
      ...room,
      houseId,
      advertiser: agent.name,
      advertUpdatedOn: shiftDay(sink.today, -random.int(12)),
      twinOf: room.roomId,
    });
  }
  return {
    ...original,
    houseId,
    sourceId: agent.sourceId,
    operator: agent.name,
    duplicateOf: original.houseId,
    url: `https://sample.invalid/${agent.sourceId}/${houseId}`,
  };
}

const sourceRecord = (operator: SampleOperator): SourceRecord => ({
  sourceId: operator.sourceId,
  name: operator.name,
  url: `https://sample.invalid/${operator.sourceId}`,
  kind: "sample",
  stillFree: 0.9,
  goneTauDays: 14,
  checkMaxAgeMinutes: 1440,
  photoDisplay: "none",
});

export function makeSampleHomes(input: SampleInput): SampleHomes {
  if (input.localities.length === 0 || input.stations.length === 0)
    throw new Error("Sample homes need at least one locality and one station");
  const random = createRandom(input.seed);
  const places = preparePlaces(random, input);
  const duplicates = Math.floor(input.houses * DUPLICATE_SHARE);
  const drafts = Array.from({ length: input.houses - duplicates }, (_, i) =>
    draftHouse(random, places, i + 1),
  );
  const spreads = spreadOf(drafts);
  const sink: Sink = { random, today: input.today ?? SAMPLE_TODAY, rooms: [] };
  for (const draft of drafts) {
    draft.house.sourceUpdatedOn = shiftDay(sink.today, -random.int(10));
    priceHouse(sink, draft, spreads[draft.house.homeType]);
  }
  const houses = drafts.map((d) => d.house);
  const flats = houses.filter((h) => h.homeType === "apartment");
  for (let i = 0; i < duplicates && flats.length > 0; i++) {
    const original = flats[Math.floor((i * flats.length) / duplicates)]!;
    houses.push(addDuplicate(sink, original, houses.length + 1));
  }
  const sources = [...SHARE_OPERATORS, ...FLAT_AGENTS].map(sourceRecord);
  return { houses, rooms: sink.rooms, sources };
}
