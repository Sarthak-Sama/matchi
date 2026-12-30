import { describe, expect, it } from "vitest";

import { UNKNOWN_FEES, type Fee, type FeeKey, type Fees } from "../../contracts/fees.js";
import type { HouseRecord, RoomRecord, SourceRecord } from "../../contracts/homes.js";
import { createEngine } from "../index.js";
import { createRng } from "../rng.js";
import { SYNTHETIC_PARAMS, syntheticAreas, syntheticTimes } from "../synthetic-fixtures.js";
import type { Belief, Evidence, HomeInventory, Profile, TasteSpace } from "../types.js";
import { Scorer } from "./candidates.js";
import { buildCatalog, type Catalog } from "./inventory.js";
import { rankHomes } from "./recommend.js";
import { openSearch, screen, type HomeSearchInput } from "./screen.js";
import { houseOfUnit } from "./utility.js";
import { factReader } from "./wishes.js";

const NOW = Date.parse("2026-12-26T06:00:00Z");
const DAY = 86_400_000;
const at = "2026-12-26T03:00:00Z";
const areas = syntheticAreas(60);
const times = syntheticTimes(areas);
const trip = { label: "Office", tripsPerWeek: 5, period: "peak" } as const;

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
const known = (yen: number): Fee => ({ state: "known", yen, from: "listing", at });
const zero: Fee = { state: "zero", from: "listing", at };
const feesOf = (stated: Partial<Record<FeeKey, Fee>>): Fees => ({
  ...(Object.fromEntries(Object.keys(UNKNOWN_FEES).map((key) => [key, zero])) as Fees),
  ...stated,
});

interface Stock {
  houses: HouseRecord[];
  rooms: RoomRecord[];
  minutes: Float32Array;
}

function stockOf(count: number, seed: number): Stock {
  const rng = createRng(seed);
  const houses: HouseRecord[] = [];
  const rooms: RoomRecord[] = [];
  const minutes = new Float32Array(count);
  for (let h = 0; h < count; h++) {
    const area = rng.int(areas.length);
    const isShare = rng.next() < 0.4;
    const walkMinutes = 1 + rng.int(18);
    const yearBuilt = 1975 + rng.int(50);
    minutes[h] = times["work"]![area]! + walkMinutes;
    houses.push({
      ...noPhotos,
      houseId: `h${String(h)}`,
      sourceId: "own",
      duplicateOf: null,
      operator: `operator ${String(rng.int(40))}`,
      nameJa: `見本${String(h)}`,
      nameEn: null,
      url: "https://example.invalid",
      homeType: isShare ? "share_house" : "apartment",
      localityId: areas[area]!.locality_id,
      lat: null,
      lon: null,
      access: [{ stationGroupId: `s${String(area)}`, walkMinutes, stated: true }],
      yearBuilt,
      yearRenovated: null,
      residents: isShare ? 5 + rng.int(30) : null,
      showers: isShare ? 1 + rng.int(4) : null,
      facilities: ["lounge", "gym", "roof"].slice(rng.int(4)),
      facts: { auto_lock: rng.next() < 0.7 },
      sourceUpdatedOn: null,
      expiresAt: null,
    });
    const offered = 1 + rng.int(7);
    for (let r = 0; r < offered; r++) {
      const roomId = `r${String(h)}-${String(r)}`;
      const previous = rooms.at(-1);
      if (r > 0 && previous && rng.next() < 0.25) {
        // The same room advertised again at another price.
        const rentYen = previous.rentYen! + 1_000 * rng.int(4);
        rooms.push({ ...previous, roomId, rentYen, twinOf: previous.twinOf ?? previous.roomId });
        continue;
      }
      const sizeSqm = isShare ? 6 + rng.next() * 9 : 16 + rng.next() * 34;
      const usual = (isShare ? 21_000 : 13_500) * Math.sqrt(sizeSqm) * (isShare ? 0.95 : 1.2);
      const age = 2026 - yearBuilt;
      const rent = usual * Math.exp(-0.006 * age - 0.01 * walkMinutes + 0.1 * rng.normal());
      rooms.push({
        ...noPhotos,
        roomId,
        houseId: `h${String(h)}`,
        label: null,
        roomType: isShare ? "private" : "unit",
        layout: isShare ? null : "2DK",
        sizeSqm,
        floor: 2,
        ownBath: !isShare,
        ownToilet: !isShare,
        ownKitchen: !isShare,
        furnished: isShare,
        rentYen: Math.round(rent / 500) * 500,
        fees: feesOf({ common: known(5_000), cleaning: rng.next() < 0.5 ? known(30_000) : zero }),
        rentTerms: [],
        minMonths: null,
        maxMonths: null,
        termMonths: null,
        availableFrom: new Date(NOW + rng.int(90) * DAY).toISOString().slice(0, 10),
        status: rng.next() < 0.85 ? "open" : "closed",
        bedrooms: [
          { tatami: 6, ownDoor: true },
          { tatami: 5, ownDoor: rng.next() < 0.6 },
        ].slice(0, isShare ? 1 : 2),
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
      });
    }
  }
  return { houses, rooms, minutes };
}

function inventoryOf(stock: Stock, anchors: readonly string[]): HomeInventory {
  const catalog = buildCatalog({
    houses: stock.houses,
    rooms: stock.rooms,
    sources: [source],
    feePriors: [],
    localityIds: areas.map((area) => area.locality_id),
  });
  const minutes = Object.fromEntries(anchors.map((id) => [id, stock.minutes]));
  return { parts: [{ catalog, minutes }], now: NOW };
}

const BUDGET = 95_000;
const wantsAutoLock = [{ fact: "auto_lock", strength: "must" }] as const;
const alone: Profile = {
  anchors: [{ ...trip, id: "work" }],
  budget: { value: BUDGET, firm: true },
  enoughMultipliers: {},
  home: { types: [], wishes: [...wantsAutoLock] },
};
const friends: Profile = {
  ...alone,
  anchors: [
    { ...trip, id: "work", person: 1 },
    { ...trip, id: "work2", tripsPerWeek: 3, person: 2 },
  ],
  home: {
    types: [],
    wishes: [...wantsAutoLock],
    party: { people: 2, ownDoors: true, moneyIs: "each", maxGapDays: 45 },
  },
};
const timesOf = (profile: Profile) =>
  Object.fromEntries(profile.anchors.map(({ id }) => [id, times["work"]!]));

function engineFor(profile: Profile, seed = 42) {
  const engine = createEngine(areas, SYNTHETIC_PARAMS, seed);
  engine.setProfile(profile, timesOf(profile));
  return engine;
}

type Inside = { built(): Pick<HomeSearchInput, "belief" | "ctx"> };
const insideOf = (engine: unknown) => (engine as Inside).built();
const beliefOf = (engine: unknown): Pick<Belief, "theta" | "weights"> => {
  const { theta, weights } = insideOf(engine).belief;
  return { theta: Float64Array.from(theta), weights: Float64Array.from(weights) };
};

const space: TasteSpace = {
  spaceId: "test",
  dims: 2,
  words: ["modern"],
  covariance: [1, 0, 0.5, 0, 1, 0.2, 0.5, 0.2, 1],
};

it("works out ground floor or lift from the floor and the lift", () => {
  const { houses, rooms } = stockOf(1, 1);
  const cases = [
    [1, false],
    [3, true],
    [3, false],
    [-1, false],
    [3, undefined],
  ] as const;
  const catalog = buildCatalog({
    houses,
    rooms: cases.map(([floor, lift], i) => ({
      ...rooms[0]!,
      roomId: `c${String(i)}`,
      floor,
      facts: lift === undefined ? {} : { lift },
    })),
    sources: [source],
    feePriors: [],
    localityIds: areas.map((area) => area.locality_id),
  }) as Catalog;
  const read = factReader(catalog, "ground_or_lift");
  // 1 is yes, 2 is no, 0 is not stated.
  expect(cases.map((_, room) => read(0, room))).toEqual([1, 1, 2, 0, 0]);
});

describe("evidence about homes", () => {
  it("outlives the homes it was about", () => {
    const stock = stockOf(80, 3);
    const live = engineFor(alone);
    live.setTasteSpace(space);
    const session = live.homes(inventoryOf(stock, ["work"]));
    const rows = session.list({ sort: "best", only: [], from: 0, count: 6 }).rows;
    const vectors = rows.map((row) => session.vector(row.houseId));
    const said = { strength: "normal", source: "tap" } as const;
    const evidence: Evidence[] = [
      { ...said, type: "choose_home", chosen: vectors[3]!, over: [vectors[0]!, vectors[1]!] },
      { ...said, type: "style_word", word: "modern", sign: 1, space: "test" },
      { ...said, type: "reject_home", home: vectors[1]!, set: [vectors[2]!], reason: "cost" },
    ];
    const before = beliefOf(live);
    for (const item of evidence) expect(live.observe(item).ok).toBe(true);

    const replay = engineFor(alone);
    replay.setTasteSpace(space);
    const empty: HomeInventory = { parts: [], now: NOW };
    for (const item of evidence) {
      expect(replay.homes(empty).recommend().total).toBe(0);
      expect(replay.observe(JSON.parse(JSON.stringify(item))).ok).toBe(true);
    }
    expect(beliefOf(replay)).toEqual(beliefOf(live));
    expect(beliefOf(live)).not.toEqual(before);
  });

  it("learns a taste from photos that outlives them, and asks when two picks disagree", () => {
    const stock = stockOf(80, 3);
    const rng = createRng(7);
    // Every other house has been photographed; the first style number is how modern it looks.
    stock.houses.forEach((house, h) => {
      if (h % 2 === 1) return;
      const z = [rng.normal(), rng.normal()];
      Object.assign(house, { style: z, wordScores: [z[0]], stylePhotos: 4 });
    });
    const inventory = inventoryOf(stock, ["work"]);
    const styleOf = new Map(stock.houses.map((house) => [house.houseId, house.style]));
    const open = () => {
      const engine = engineFor(alone);
      engine.setTasteSpace(space);
      return engine;
    };
    const rowsOf = (engine: ReturnType<typeof open>) =>
      engine.homes(inventory).list({ sort: "best", only: [], from: 0, count: 80 }).rows;
    const plain = new Map(rowsOf(open()).map(({ houseId, rank }) => [houseId, rank]));
    // How many places, and how many yen for their looks, homes with a modern look gain over the
    // others with photos, and how many places homes without photos gain over all.
    const gains = (engine: ReturnType<typeof open>) => {
      const moved = rowsOf(engine).map(({ houseId, rank, breakdown }) => ({
        z: styleOf.get(houseId),
        places: plain.get(houseId)! - rank,
        yen: breakdown.taste,
      }));
      const mean = (of: typeof moved, key: "places" | "yen"): number =>
        of.reduce((sum, home) => sum + home[key], 0) / of.length;
      const modern = moved.filter(({ z }) => z && z[0]! > 0.5);
      const dated = moved.filter(({ z }) => z && z[0]! < -0.5);
      return {
        places: mean(modern, "places") - mean(dated, "places"),
        yen: mean(modern, "yen") - mean(dated, "yen"),
        unseen: mean(
          moved.filter(({ z }) => !z),
          "places",
        ),
      };
    };
    const photo = (id: string, look: number) => ({ photo: id, z: [look, 0], words: [look] });
    const tap = { strength: "normal", source: "tap" } as const;
    const pick = (id: string, chosen: number, rejected: number[]): Evidence => ({
      ...tap,
      id,
      type: "pick_style",
      space: "test",
      chosen: [photo(`${id}+`, chosen)],
      rejected: rejected.map((look, i) => photo(`${id}-${String(i)}`, look)),
    });
    const grid = pick("e1", 1.5, [-1.5, -1, 0, -1.2]);
    const pair = pick("e2", 1.5, [-1.5]);
    const looksOf = (id: string) => open().homes(inventory).vector(id);
    const byLook = [...plain.keys()]
      .filter((id) => styleOf.get(id))
      .sort((a, b) => styleOf.get(a)![0]! - styleOf.get(b)![0]!);
    const turnedDown: Evidence = {
      ...tap,
      type: "reject_home",
      home: looksOf(byLook[0]!),
      set: [looksOf(byLook.at(-1)!)],
      reason: "looks",
    };
    const word: Evidence = { ...tap, type: "style_word", word: "modern", sign: 1, space: "test" };
    for (const item of [grid, pair, turnedDown, word]) {
      const engine = open();
      expect(engine.observe(item).ok).toBe(true);
      const { places, yen, unseen } = gains(engine);
      expect(places, item.type).toBeGreaterThan(0);
      expect(yen, item.type).toBeGreaterThan(0.01 * BUDGET);
      expect(Math.abs(unseen), item.type).toBeLessThan(5);
    }

    const live = open();
    const replay = open();
    const empty: HomeInventory = { parts: [], now: NOW };
    for (const item of [grid, pair, turnedDown]) {
      expect(live.observe(item)).not.toHaveProperty("conflictsWith");
      replay.homes(empty).recommend();
      replay.observe(JSON.parse(JSON.stringify(item)));
    }
    expect(rowsOf(replay)).toEqual(rowsOf(live));

    const against = live.observe(pick("e9", -1.5, [1.5]));
    expect(against).toHaveProperty("conflictsWith");
    const restored = engineFor(alone);
    restored.restore(live.snapshot(), timesOf(alone));
    restored.setTasteSpace(space);
    for (const engine of [live, restored]) {
      expect(engine.homes(inventory).recommend().nextQuestion).toMatchObject({
        kind: "clarify_conflict",
        itemId: "e9",
      });
      expect(engine.snapshot().evidence).toHaveLength(4);
    }
  });
});

// The filters again, straight from the request, so the ranking does not check itself.
function housesThatFit(stock: Stock, people: number): string[] {
  return stock.houses
    .filter((house) => {
      if (house.facts.auto_lock !== true) return false;
      const isShare = house.homeType === "share_house";
      const opens = new Map<string, number>();
      for (const room of stock.rooms) {
        if (room.houseId !== house.houseId || room.status !== "open") continue;
        const payers = isShare ? 1 : people;
        if ((room.rentYen! + 5_000) / payers > BUDGET) continue;
        const day = Math.max(0, (Date.parse(room.availableFrom!) - NOW) / DAY);
        if (day > 60) continue;
        if (!isShare && room.bedrooms.filter((b) => b.ownDoor).length < people) continue;
        const advert = room.twinOf ?? room.roomId;
        opens.set(advert, Math.min(day, opens.get(advert) ?? Infinity));
      }
      const days = [...opens.values()].sort((a, b) => a - b);
      const needed = isShare ? people : 1;
      return days.some((day, i) => (days[i + needed - 1] ?? Infinity) - day <= 45);
    })
    .map((house) => house.houseId);
}

describe.each([
  ["one person", alone, 1],
  ["two friends who need a room each", friends, 2],
] as const)("%s", (_, profile, people) => {
  const stock = stockOf(700, 12);
  const inventory = inventoryOf(
    stock,
    profile.anchors.map(({ id }) => id),
  );

  it("ranks the home almost everyone would choose", () => {
    const { belief, ctx } = insideOf(engineFor(profile));
    const search = openSearch({
      inventory,
      belief,
      ctx,
      profile,
      seed: 42,
      space: null,
      log: [],
      conflict: null,
      questionsAsked: 0,
    })!;
    const ranking = rankHomes(search, screen(search));
    const { scene, columns } = ranking;
    expect(scene.units.count).toBeGreaterThan(300);
    expect(columns.length).toBeLessThan(ranking.order.length);
    const ranked = new Set(columns);
    const scorer = new Scorer(scene);
    const rng = createRng(99);
    const sampled = 1_000;
    let found = 0;
    for (let s = 0; s < sampled; s++) {
      let left = rng.next();
      let person = 0;
      while (person < belief.n - 1 && (left -= belief.weights[person]!) > 0) person++;
      const values = scorer.forParticle(belief, person);
      let best = 0;
      for (let u = 1; u < values.length; u++) if (values[u]! > values[best]!) best = u;
      if (ranked.has(search.buildings.ofHouse[houseOfUnit(scene, best)]!)) found++;
    }
    expect(found / sampled).toBeGreaterThanOrEqual(0.99);
  });

  it("lists every home that fits once, and no other", () => {
    const session = engineFor(profile).homes(inventory);
    const { total, excluded, openCount } = session.recommend();
    const pages = Array.from({ length: Math.ceil(total / 50) }, (_, page) =>
      session.list({ sort: "best", only: [], from: page * 50, count: 50 }),
    );
    const rows = pages.flatMap((page) => page.rows);
    const fit = housesThatFit(stock, people);
    expect(fit.length).toBeGreaterThan(100);
    expect(rows.map((row) => row.houseId).sort()).toEqual([...fit].sort());
    expect(rows.map((row) => row.rank)).toEqual(rows.map((_, i) => i + 1));
    const leftOut = Object.values(excluded).reduce((sum, count) => sum + count, 0);
    expect(total + leftOut - excluded.closed).toBe(openCount);

    const advertOf = new Map(stock.rooms.map((room) => [room.roomId, room.twinOf ?? room.roomId]));
    for (const row of rows) {
      expect(new Set(row.roomIds.map((id) => advertOf.get(id))).size).toBe(row.roomIds.length);
    }
  });
});

it("keeps share houses when two friends ask for two bedrooms", () => {
  const stock = stockOf(700, 12);
  const inventory = inventoryOf(
    stock,
    friends.anchors.map(({ id }) => id),
  );
  const sharesFor = (profile: Profile) =>
    engineFor(profile)
      .homes(inventory)
      .list({ sort: "best", only: [], from: 0, count: 1_000 })
      .rows.map((row) => row.houseId)
      .filter((id) => stock.houses.find((h) => h.houseId === id)!.homeType === "share_house");
  const wishes = [...wantsAutoLock, { fact: "bedrooms", min: 2, strength: "must" } as const];
  const shares = sharesFor({ ...friends, home: { ...friends.home!, wishes } });
  expect(shares.length).toBeGreaterThan(0);
  expect(shares.sort()).toEqual(sharesFor(friends).sort());
});
