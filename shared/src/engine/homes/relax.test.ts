import { describe, expect, it } from "vitest";

import { UNKNOWN_FEES, type Fee, type FeeKey, type Fees } from "../../contracts/fees.js";
import type { HouseRecord, RoomRecord, SourceRecord } from "../../contracts/homes.js";
import { ProfileSchema } from "../contract/profile.js";
import { createEngine } from "../index.js";
import { SYNTHETIC_PARAMS, syntheticAreas } from "../synthetic-fixtures.js";
import type { HomeInventory, Profile } from "../types.js";
import { buildCatalog } from "./inventory.js";

const NOW = Date.parse("2026-12-26T06:00:00Z");
const at = "2026-12-26T03:00:00Z";
const areas = syntheticAreas(3);

const source: SourceRecord = {
  sourceId: "own",
  name: "Invented owner",
  url: "https://example.invalid",
  kind: "owner",
  stillFree: 1,
  goneTauDays: 14,
  checkMaxAgeMinutes: 1440,
  photoDisplay: "none",
};
const noPhotos = {
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
};
const zero: Fee = { state: "zero", from: "listing", at };
const feesOf = (deposit: number): Fees => ({
  ...(Object.fromEntries(Object.keys(UNKNOWN_FEES).map((key) => [key, zero])) as Fees),
  ...({ deposit: { state: "known", yen: deposit, from: "listing", at } } satisfies Partial<
    Record<FeeKey, Fee>
  >),
});

const houseOf = (houseId: string, more: Partial<HouseRecord> = {}): HouseRecord => ({
  ...noPhotos,
  houseId,
  sourceId: "own",
  duplicateOf: null,
  operator: `operator ${houseId}`,
  nameJa: `見本${houseId}`,
  nameEn: null,
  url: "https://example.invalid",
  homeType: "share_house",
  localityId: areas[0]!.locality_id,
  lat: null,
  lon: null,
  access: [{ stationGroupId: "asked", walkMinutes: 5, stated: true }],
  yearBuilt: 2015,
  yearRenovated: null,
  residents: 10,
  showers: 2,
  facilities: [],
  facts: {},
  sourceUpdatedOn: null,
  expiresAt: null,
  ...more,
});

const roomOf = (
  roomId: string,
  houseId: string,
  { deposit = 0, ...more }: Partial<RoomRecord> & { deposit?: number } = {},
): RoomRecord => ({
  ...noPhotos,
  roomId,
  houseId,
  label: null,
  roomType: "private",
  layout: null,
  sizeSqm: 9,
  floor: 2,
  ownBath: null,
  ownToilet: null,
  ownKitchen: null,
  furnished: true,
  rentYen: 50_000,
  fees: feesOf(deposit),
  rentTerms: [],
  minMonths: null,
  maxMonths: null,
  termMonths: null,
  availableFrom: null,
  status: "open",
  bedrooms: [],
  facts: {},
  previewUrl: null,
  advertiser: null,
  advertUpdatedOn: null,
  twinOf: null,
  baitRisk: null,
  firstSeenAt: at,
  lastSeenAt: at,
  checkedAt: at,
  checkResult: "open",
  reportedGoneAt: null,
  ...more,
});

function sessionOf(profile: Profile, houses: HouseRecord[], rooms: RoomRecord[]) {
  const catalog = buildCatalog({
    houses,
    rooms,
    sources: [source],
    feePriors: [],
    localityIds: areas.map((area) => area.locality_id),
  });
  const inventory: HomeInventory = {
    parts: [{ catalog, minutes: {} }],
    now: NOW,
    placeStations: { Asked: ["asked"] },
    placeRings: [
      { km: 2, stations: ["asked", "next"] },
      { km: 4, stations: ["asked", "next", "far"] },
    ],
  };
  const engine = createEngine(areas, SYNTHETIC_PARAMS, 7);
  engine.setProfile(profile, {});
  return engine.homes(inventory);
}

const near = (stationGroupId: string): Partial<HouseRecord> => ({
  access: [{ stationGroupId, walkMinutes: 5, stated: true }],
});

describe("two limits that only open something together", () => {
  const profile: Profile = {
    anchors: [],
    budget: { value: 60_000, firm: true },
    enoughMultipliers: {},
    home: {
      types: ["share_house"],
      wishes: [],
      places: [{ name: "Asked", maxWalk: 10 }],
      moveInBudget: { value: 80_000, firm: true },
    },
  };
  // Move-in is the first month and the deposit.
  const houses = [
    houseOf("near-dear", near("far")),
    houseOf("near-small", near("next")),
    houseOf("hopeless", near("nowhere")),
    houseOf("flat", { homeType: "apartment" }),
  ];
  const rooms = [
    roomOf("r1", "near-dear", { deposit: 33_000 }),
    roomOf("r2", "near-small", { deposit: 37_000 }),
    roomOf("r3", "hopeless"),
    roomOf("r4", "flat", { roomType: "unit", rentYen: null }),
  ];
  const session = sessionOf(profile, houses, rooms);

  it("offers the smallest pair and the home it opens, and never as a pick", () => {
    expect(session.recommend()).toMatchObject({ total: 0, shortlist: [] });
    const [option, ...others] = session.relax();
    expect(others).toEqual([]);
    expect(option).toMatchObject({ homesGained: 1, bestHouseId: "near-small" });
    expect(option!.changes.map(({ limit, newValue }) => [limit, newValue])).toEqual([
      ["place", 2],
      ["move_in_budget", 88_000],
    ]);
    const [miss, ...more] = session.nearMisses();
    expect(more).toEqual([]);
    expect(miss).toMatchObject({ kind: "change", isBetter: false, changes: option!.changes });
    expect(miss!.best).toMatchObject({ houseId: "near-small", roomIds: ["r2"] });
  });

  it("counts a home of another kind as that, whatever else it lacks", () => {
    expect(session.recommend().excluded).toMatchObject({ home_type: 1, no_price: 0, place: 3 });
  });

  it("offers no pair when one change is enough", () => {
    const single = sessionOf(profile, houses, [...rooms, roomOf("r5", "hopeless")]);
    const withOne = sessionOf(
      profile,
      [...houses, houseOf("one", near("next"))],
      [...rooms, roomOf("r6", "one")],
    );
    expect(single.relax()[0]!.changes).toHaveLength(2);
    expect(withOne.relax().every(({ changes }) => changes.length === 1)).toBe(true);
    expect(withOne.nearMisses()[0]!.best.houseId).toBe("one");
  });
});

describe("a small step when plenty fits", () => {
  const profile: Profile = {
    anchors: [],
    budget: { value: 60_000, firm: true },
    enoughMultipliers: {},
    home: { types: [], wishes: [] },
  };
  const plenty = Array.from({ length: 12 }, (_, i) => `fits${String(i)}`);
  const withOneOver = (over: Partial<RoomRecord>) =>
    sessionOf(
      profile,
      [...plenty, "over"].map((id) => houseOf(id)),
      [...plenty.map((id) => roomOf(`r-${id}`, id)), roomOf("r-over", "over", over)],
    );
  const roomy = { sizeSqm: 60, ownBath: true, ownToilet: true, ownKitchen: true };

  it("is offered once when it opens a clearly better home, which stays out of the list", () => {
    const session = withOneOver({ ...roomy, rentYen: 62_000 });
    const { shortlist, total } = session.recommend();
    expect(total).toBe(12);
    expect(shortlist.map(({ houseId }) => houseId)).not.toContain("over");
    const misses = session.nearMisses();
    expect(misses).toHaveLength(1);
    expect(misses[0]).toMatchObject({
      isBetter: true,
      changes: [{ limit: "budget", from: 60_000, newValue: 63_000 }],
      best: { houseId: "over" },
    });
  });

  it.each([
    ["no better than what fits", { rentYen: 62_000 }],
    ["a big step away", { ...roomy, rentYen: 72_000 }],
    ["not confirmed as free", { ...roomy, rentYen: 62_000, status: "unknown", checkResult: null }],
  ] as const)("is not offered for a home that is %s", (_, over) => {
    expect(withOneOver(over).nearMisses()).toEqual([]);
  });
});

describe("a flat each in one building", () => {
  const friends: Profile = {
    anchors: [],
    budget: { value: 90_000, firm: true },
    enoughMultipliers: {},
    home: {
      types: [],
      wishes: [{ fact: "auto_lock", strength: "must" }],
      party: { people: 2, ownDoors: true, moneyIs: "each", maxGapDays: 30 },
    },
  };
  const flat = (id: string, name: string, facts = { auto_lock: true }): HouseRecord =>
    houseOf(id, { homeType: "apartment", nameJa: name, facts });
  const studio = (id: string, houseId: string, more: Partial<RoomRecord> = {}): RoomRecord =>
    roomOf(id, houseId, {
      roomType: "unit",
      layout: "1K",
      sizeSqm: 20,
      rentYen: 80_000,
      facts: { friends_may_share: false },
      ...more,
    });
  const missesOf = (houses: HouseRecord[], rooms: RoomRecord[]) => {
    const session = sessionOf(friends, houses, rooms);
    expect(session.recommend().total).toBe(0);
    return session.nearMisses().filter(({ kind }) => kind === "flats_each");
  };

  it("needs two different flats that each fit one person, and gives each its own cost", () => {
    const houses = [flat("a", "見本ハイツ"), flat("b", "見本ハイツ")];
    const [miss] = missesOf(houses, [
      studio("a1", "a"),
      studio("b1", "b", { floor: 3, rentYen: 85_000 }),
    ]);
    expect(miss).toMatchObject({ homesGained: 1, changes: [] });
    expect([...miss!.best.roomIds].sort()).toEqual(["a1", "b1"]);
    expect(miss!.best.stays.map((stay) => [stay.sharedBy, stay.monthlyYen]).sort()).toEqual([
      [1, 80_000],
      [1, 85_000],
    ]);
  });

  it.each([
    ["the same flat advertised twice", {}, {}, "見本ハイツ"],
    ["one over what one person can pay", { floor: 3, rentYen: 95_000 }, {}, "見本ハイツ"],
    ["one that opens months later", { floor: 3, availableFrom: "2027-02-20" }, {}, "見本ハイツ"],
    ["one without a must", { floor: 3 }, { auto_lock: false }, "見本ハイツ"],
    ["another building", { floor: 3 }, {}, "別の見本"],
  ])("does not pair a flat with %s", (_, room, facts, name) => {
    const houses = [flat("a", "見本ハイツ"), flat("b", name, { auto_lock: true, ...facts })];
    expect(missesOf(houses, [studio("a1", "a"), studio("b1", "b", room)])).toEqual([]);
  });
});

describe("a layout nobody stated", () => {
  const flat = (id: string, sizeSqm: number): [HouseRecord, RoomRecord] => [
    houseOf(id, { homeType: "apartment" }),
    roomOf(`${id} room`, id, { roomType: "unit", bedrooms: [], sizeSqm }),
  ];

  it("counts a flat as the one asked for only when it is big enough to be one", () => {
    const flats = [flat("tiny", 14), flat("roomy", 41)];
    const session = sessionOf(
      ProfileSchema.parse({
        budget: { value: 90_000, firm: true },
        home: { types: ["apartment"], layouts: ["1LDK"], stayMonths: 12 },
      }),
      flats.map(([house]) => house),
      flats.map(([, room]) => room),
    );
    expect(session.recommend().shortlist.map((home) => home.houseId)).toEqual(["roomy"]);
    expect(session.whyNot("tiny")).toMatchObject({ kind: "excluded", why: "layout" });
  });
});
