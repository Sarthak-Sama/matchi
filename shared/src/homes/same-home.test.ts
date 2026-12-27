import { describe, expect, it } from "vitest";

import { narrowSearchFor, operatorName, tieOnlyMatches } from "../server/index.js";
import { mayBeSameHome, placeNames, sameHome, type HomeIdentity } from "./same-home.js";

const portals: HomeIdentity = {
  siteId: "portal",
  buildingName: "見本レジデンス",
  stations: ["s1"],
  wardCode: "13199",
  addressBlock: "見本町1",
  lat: null,
  lon: null,
  roomNumber: "302",
  layout: "1K",
  sizeSqm: 25.33,
  floor: 3,
  builtYear: 2012,
  rentYen: 90_000,
  photoHashes: [],
};
const other = (changes: Partial<HomeIdentity>): HomeIdentity => ({
  ...portals,
  siteId: "agent",
  ...changes,
});

describe("one room in two adverts", () => {
  it("needs the number and size, with or without the building's name", () => {
    expect(sameHome(portals, other({ rentYen: 87_000 }))).toBe(true);
    expect(sameHome(portals, other({ buildingName: null, rentYen: 87_000 }))).toBe(true);
  });

  it.each<[string, Partial<HomeIdentity>]>([
    ["the building's name alone", { roomNumber: null, sizeSqm: null, floor: null, layout: null }],
    ["another number", { roomNumber: "303" }],
    ["another floor", { roomNumber: null, floor: 4 }],
    ["another building", { buildingName: "見本レジデンスII" }],
    ["another ward", { wardCode: "13198" }],
    ["no name and another layout", { buildingName: null, layout: "2DK" }],
    ["no name and a rent far off", { buildingName: null, rentYen: 120_000 }],
  ])("is never tied on %s", (_, changes) => {
    expect(sameHome(portals, other(changes))).toBe(false);
    expect(mayBeSameHome(portals, other({ roomNumber: null, ...changes }))).toBe(false);
  });

  it("may be tied without a number, but not when a second flat fits as well", () => {
    const tied = (id: string, home: HomeIdentity) => ({
      id,
      houseId: id,
      kind: "apartment" as const,
      home,
    });
    const unnumbered = other({ roomNumber: null });
    const pointers = (homes: ReturnType<typeof tied>[]) =>
      tieOnlyMatches(homes, new Map(homes.map(({ id }) => [id, null])));
    expect(pointers([tied("1", portals), tied("2", unnumbered)]).get("2")).toBe("1");
    const alike = [
      tied("1", portals),
      tied("2", unnumbered),
      tied("3", { ...portals, roomNumber: "303" }),
    ];
    expect([...pointers(alike).values()]).toEqual([null, null, null]);
  });

  it("does not take a site's own title for a building's name", () => {
    expect(placeNames("r-store", "光の部屋", null).buildingName).toBeNull();
    expect(placeNames("agent", "見本ハイツ(302)", null).roomNumber).toBe("302");
  });
});

it("counts businesses, never people", () => {
  expect(operatorName("株式会社見本ハウス")).toBe("見本ハウス");
  for (const text of ["見本 太郎", "Taro Mihon", "info@example.invalid", "見本ハウス 03-0000-0000"])
    expect(operatorName(text)).toBeNull();
});

it("asks for a flat's other adverts only when the search stays narrow, and names no home", () => {
  const book = { byKey: new Map(), byId: new Map(), wards: [] };
  const station = { id: "s1", wardCode: "13199" };
  const known = { ...book, byId: new Map([["s1", station]]) } as unknown as Parameters<
    typeof narrowSearchFor
  >[0];
  const flat = {
    address: null,
    stationIds: ["s1"],
    sizeSqm: 25.33,
    rentYen: 90_000,
    commonYen: 5_000,
    builtYear: 2012,
    sourceId: "portal",
  };
  expect(narrowSearchFor(known, flat)).toEqual({
    v: 1,
    ward: "13199",
    sizeSqm: 25.33,
    rentYen: 90_000,
    monthlyYen: 95_000,
    builtYear: 2012,
    except: "portal",
  });
  expect(narrowSearchFor(known, { ...flat, sizeSqm: null })).toBeNull();
  expect(narrowSearchFor(book, flat)).toBeNull();
});
