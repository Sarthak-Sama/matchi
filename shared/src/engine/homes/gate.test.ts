import { describe, expect, it } from "vitest";

import { UNKNOWN_FEES, type Fee, type Fees } from "../../contracts/fees.js";
import type { HouseRecord, RoomRecord, SourceRecord } from "../../contracts/homes.js";
import { createEngine } from "../index.js";
import { SYNTHETIC_PARAMS, syntheticAreas, syntheticTimes } from "../synthetic-fixtures.js";
import type { HomeGate } from "../types.js";
import { buildCatalog } from "./inventory.js";

const NOW = Date.parse("2026-12-26T06:00:00Z");
const HOUR = 3_600_000;
const hoursAgo = (hours: number): string => new Date(NOW - hours * HOUR).toISOString();
const daysAgo = (days: number): string => hoursAgo(days * 24).slice(0, 10);

const areas = syntheticAreas(4);
const workMinutes = syntheticTimes(areas)["work"]!;
const none: Fee = { state: "zero", from: "listing", at: hoursAgo(3) };
const fees = Object.fromEntries(Object.keys(UNKNOWN_FEES).map((key) => [key, none])) as Fees;
const noPhotos = {
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
};

const siteOf = (sourceId: string, kind: SourceRecord["kind"]): SourceRecord => ({
  sourceId,
  name: `Invented ${sourceId}`,
  url: "https://example.invalid",
  kind,
  stillFree: 1,
  goneTauDays: 14,
  checkMaxAgeMinutes: 1440,
  photoDisplay: "none",
});
const sources = [siteOf("owner", "owner"), siteOf("agent", "agent"), siteOf("portal", "portal")];

interface Home {
  house: HouseRecord;
  room: RoomRecord;
}

function homeOn(
  sourceId: string,
  id: string,
  rentYen: number,
  { house, room }: { house?: Partial<HouseRecord>; room?: Partial<RoomRecord> } = {},
): Home {
  const isShare = house?.homeType === "share_house";
  return {
    house: {
      ...noPhotos,
      houseId: id,
      sourceId,
      duplicateOf: null,
      operator: "",
      nameJa: `見本${id}`,
      nameEn: null,
      url: "https://example.invalid",
      homeType: "apartment",
      localityId: areas[0]!.locality_id,
      lat: null,
      lon: null,
      access: [{ stationGroupId: "s0", walkMinutes: 5, stated: true }],
      yearBuilt: 2015,
      yearRenovated: null,
      residents: null,
      showers: null,
      facilities: [],
      facts: {},
      sourceUpdatedOn: null,
      expiresAt: null,
      ...house,
    },
    room: {
      ...noPhotos,
      roomId: `${id}-room`,
      houseId: id,
      label: null,
      roomType: isShare ? "private" : "unit",
      layout: isShare ? null : "1K",
      sizeSqm: isShare ? 10 : 22,
      floor: 2,
      ownBath: !isShare,
      ownToilet: !isShare,
      ownKitchen: !isShare,
      furnished: isShare,
      rentYen,
      fees,
      rentTerms: [],
      minMonths: null,
      maxMonths: null,
      termMonths: null,
      availableFrom: daysAgo(0),
      status: "open",
      bedrooms: [{ tatami: 6, ownDoor: true }],
      facts: {},
      previewUrl: null,
      advertiser: "Invented agency",
      advertUpdatedOn: daysAgo(1),
      twinOf: null,
      baitRisk: null,
      firstSeenAt: hoursAgo(3),
      lastSeenAt: hoursAgo(3),
      checkedAt: null,
      checkResult: null,
      reportedGoneAt: null,
      ...room,
    },
  };
}

function recommend(homes: readonly Home[]) {
  const engine = createEngine(areas, SYNTHETIC_PARAMS, 42);
  engine.setProfile(
    {
      anchors: [{ id: "work", label: "Office", tripsPerWeek: 5, period: "peak" }],
      budget: { value: 145_000, firm: true },
      enoughMultipliers: {},
      home: { types: [], wishes: [] },
    },
    { work: workMinutes },
  );
  const catalog = buildCatalog({
    houses: homes.map(({ house }) => house),
    rooms: homes.map(({ room }) => room),
    sources,
    feePriors: [],
    localityIds: areas.map((area) => area.locality_id),
  });
  const minutes = { work: new Float32Array(homes.length).fill(20) };
  const session = engine.homes({ parts: [{ catalog, minutes }], now: NOW });
  const { shortlist } = session.recommend();
  const { rows } = session.list({ sort: "best", only: [], from: 0, count: 10 });
  return { picks: shortlist.map((home) => home.houseId), rows };
}

const share: Partial<HouseRecord> = { homeType: "share_house", residents: 8, showers: 2 };
// So dear that the home under test always ranks first.
const sureHome = homeOn("owner", "sure", 110_000, { house: share });

describe("a home nobody has confirmed", () => {
  const justChecked: Partial<RoomRecord> = { checkedAt: hoursAgo(1), checkResult: "open" };
  const portalShare = homeOn("portal", "share", 45_000, { house: share });
  const old = { advertUpdatedOn: daysAgo(9) };
  const cheap = { baitRisk: 0.8 };

  it.each<[string, Home[], HomeGate, Home[]]>([
    [
      "a share house known only from a portal",
      [portalShare],
      "portal_only",
      [
        homeOn("portal", "share", 45_000, { house: { ...share, duplicateOf: "owned" } }),
        homeOn("owner", "owned", 45_000, { house: share }),
      ],
    ],
    [
      "a flat whose advert is over a week old",
      [homeOn("agent", "flat", 45_000, { room: old })],
      "unchecked",
      [homeOn("agent", "flat", 45_000, { room: { ...justChecked, advertUpdatedOn: daysAgo(0) } })],
    ],
    [
      "a home at high risk of being bait",
      [homeOn("agent", "flat", 45_000, { room: cheap })],
      "bait",
      [homeOn("agent", "flat", 45_000, { room: { ...cheap, ...justChecked } })],
    ],
  ])("%s keeps its place but is a pick only after a check", (_, homes, gate, checked) => {
    const before = recommend([...homes, sureHome]);
    expect(before.rows.map((row) => [row.rank, row.gate])).toEqual([
      [1, gate],
      [2, null],
    ]);
    expect(before.picks).toEqual(["sure"]);

    const after = recommend([...checked, sureHome]);
    expect(after.rows).toHaveLength(2);
    expect(after.rows[0]).toMatchObject({ rank: 1, gate: null });
    expect(after.picks).toHaveLength(2);
    expect(after.picks[0]).toBe(after.rows[0]!.houseId);
  });

  it("is not confirmed by reading the same portal or the same old advert again", () => {
    const again = [
      homeOn("portal", "share", 45_000, { house: share, room: justChecked }),
      homeOn("agent", "flat", 45_000, { room: { ...old, ...justChecked } }),
    ];
    const { picks, rows } = recommend([...again, sureHome]);
    expect(rows).toHaveLength(3);
    expect(picks).toEqual(["sure"]);
  });
});

describe("a flat whose cheapest advert may be bait", () => {
  it("is shown once, by the dearer advert that can be a pick", () => {
    const bait = homeOn("agent", "bait", 45_000, { room: { baitRisk: 0.8, twinOf: "fair-room" } });
    const { picks, rows } = recommend([bait, homeOn("agent", "fair", 60_000), sureHome]);
    expect(rows.map((row) => row.houseId)).toEqual(["fair", "sure"]);
    expect(rows[0]).toMatchObject({ rank: 1, gate: null });
    expect(picks).toEqual(["fair", "sure"]);
  });
});

describe("a flat on its owner's page and on an agent's", () => {
  const agents = homeOn("agent", "advert", 45_000, { room: { twinOf: "owned-room" } });

  it("costs what the owner says", () => {
    const { rows } = recommend([agents, homeOn("owner", "owned", 60_000), sureHome]);
    expect(rows.map((row) => row.houseId)).toEqual(["owned", "sure"]);
  });

  it("is gone when the owner says so", () => {
    const taken = homeOn("owner", "owned", 60_000, { room: { status: "closed" } });
    expect(recommend([agents, taken, sureHome]).rows.map((row) => row.houseId)).toEqual(["sure"]);
  });
});
