import type { AreaFeatures } from "@tokyo/shared";
import { describe, expect, it, vi } from "vitest";

import type { DbPool } from "../db.js";
import { stubToolContext } from "../test-support/engine-stub.js";
import { resolveDestination } from "./destinations.js";

const row = (id: string, nameJa: string, nameEn: string, lat: number, lon: number) => ({
  id,
  nameJa,
  nameEn,
  lat,
  lon,
  aliases: [],
  lines: 1,
});
const INSIDE = [row("inside", "新橋", "Shimbashi", 35.666, 139.758)];
const AROUND = [
  { ...row("omiya", "大宮", "Omiya", 35.906, 139.624), isReached: true },
  { ...row("tama", "多磨", "Tama", 35.68, 139.51), isReached: true },
  { ...row("center", "多摩センター", "Tama Center", 35.625, 139.423), isReached: true },
  { ...row("far", "鎌倉", "Kamakura", 35.319, 139.55), isReached: false },
];
const LANDMARKS = [
  { ...row("poi:1", "町田うどん", "Machida Udon", 35.66, 139.7), category: "landmark" },
  {
    ...row("poi:2", "北大学 A", "North University East Campus", 35.7, 139.7),
    category: "landmark",
  },
  { ...row("poi:3", "北大学 B", "North University", 35.6, 139.6), category: "landmark" },
  { ...row("poi:4", "港の塔", "Harbor Tower Hall", 35.65, 139.75), category: "landmark" },
];

const town = (id: string, name_en: string, name_ja: string, lat: number, lon: number) =>
  ({ locality_id: id, name_en, name_ja, lat, lon, ward_name_en: "Chuo" }) as AreaFeatures;
const TOWNS = [
  town("t1", "Omiya", "大宮", 35.68, 139.64),
  town("t2", "Kamakura", "鎌倉", 35.75, 139.88),
  town("t3", "Marunochi", "丸の内", 35.68, 139.764),
  town("t4", "Honcho", "本町", 35.67, 139.68),
  town("t5", "Honcho", "本町", 35.76, 139.7),
  town("t6", "Toyotamakita", "豊玉北", 35.737, 139.66),
];

const pool: DbPool = {
  query: vi.fn(async (sql: string) => {
    if (sql.includes("public.wider_stations")) return { rows: AROUND };
    if (sql.includes("public.station_groups")) return { rows: INSIDE };
    return { rows: sql.includes("public.pois") ? LANDMARKS : [] };
  }),
};
const { context } = stubToolContext(TOWNS, { pool });

describe("resolveDestination", () => {
  it.each([
    ["Shinbashi", { location: { stationId: "inside" } }],
    ["Omiya", { location: { stationId: "omiya" } }],
    ["Marunouchi", { location: { point: { lat: 35.68, lon: 139.764 } } }],
    ["Harbor Tower", { takenAs: "Harbor Tower Hall" }],
  ])("finds %s", async (name, expected) => {
    expect(await resolveDestination(context, name)).toMatchObject(expected);
  });

  it.each(["Tama", "Kamakura", "Honcho", "Chuo", "Toyota", "Machida", "North University"])(
    "leaves %s unanswered, for it would be a guess",
    async (name) => {
      expect(await resolveDestination(context, name)).toBeNull();
    },
  );
});
