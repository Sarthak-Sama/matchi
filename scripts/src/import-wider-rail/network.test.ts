import { describe, expect, it } from "vitest";

import { pastTheEdge } from "../import-wider-rail.js";
import { byStationName, serviceEdges } from "./network.js";
import type { NetworkStation, WiderService } from "./network.js";

const station = (nameJa: string, lon: number, isInWards: boolean): NetworkStation => ({
  stationGroupId: nameJa,
  nameJa,
  lat: 35.69,
  lon,
  isInWards,
});
const STATIONS = [
  station("東", 139.77, true),
  station("中", 139.7, true),
  station("西", 139.58, false),
  station("奥", 139.5, false),
];
const SERVICE: WiderService = {
  id: "fast",
  operator: "例",
  nameJa: "快速",
  nameEn: "Rapid",
  speed: "jr",
  stops: ["東", "中", "西", "奥"],
};

describe("the network around the wards", () => {
  it("adds no train between two stations inside, so times there stay as they were", () => {
    const pairs = serviceEdges(SERVICE, byStationName(STATIONS)).map(
      (edge) => `${edge.fromStationGroupId}${edge.toStationGroupId}`,
    );
    expect(pairs).toEqual(expect.arrayContaining(["東西", "中西", "西奥", "奥西"]));
    expect(pairs).not.toContain("東中");
    expect(pairs).not.toContain("中東");
  });

  it("keeps a station past the radius by name only, and never one it already covers", () => {
    const names = [
      { nameJa: "鎌倉", nameEn: "Kamakura", lat: 35.319, lon: 139.55 },
      { nameJa: "西", nameEn: "Nishi", lat: 35.69, lon: 139.58 },
    ];
    expect(pastTheEdge(names, []).map((s) => s.nameEn)).toEqual(["Kamakura"]);
  });
});
