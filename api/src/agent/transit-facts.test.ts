import type { Anchor } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import type { DbPool } from "../db.js";
import { buildGraphs } from "../domain/transit/graph.js";
import type { RailEdgeRow } from "../domain/transit/graph.js";
import {
  areaTransitFacts,
  createComputeRouteFacts,
  formatAreaTransitFacts,
} from "./transit-facts.js";

const ride = (from: string, to: string, line: string, minutes: number): RailEdgeRow => ({
  fromStationGroupId: from,
  toStationGroupId: to,
  railLineId: line,
  railLineName: line,
  edgeType: "ride",
  peakTravelMinutes: minutes,
  offpeakTravelMinutes: minutes,
  peakWaitMinutes: 0,
  offpeakWaitMinutes: 0,
  confidence: "high",
});
const both = (a: string, b: string, line: string, minutes: number) => [
  ride(a, b, line, minutes),
  ride(b, a, line, minutes),
];

/** Routes by the table the SQL names; anything else is a test mistake. */
function fakePool(handlers: Record<string, unknown[]>): DbPool {
  return {
    query: async (sql: string) => {
      const key = Object.keys(handlers).find((k) => sql.includes(k));
      if (key === undefined) throw new Error(`unexpected SQL: ${sql.slice(0, 60)}`);
      return { rows: handlers[key] };
    },
  } as unknown as DbPool;
}

describe("areaTransitFacts", () => {
  const pool = fakePool({
    "FROM near": [
      { localityId: "a", stationGroupId: "s1", walkMinutes: 4, stationJa: "甲" },
      { localityId: "a", stationGroupId: "s2", walkMinutes: 9, stationJa: "乙" },
    ],
    line_crowding: [
      {
        stationGroupId: "s1",
        operatorJa: "東京地下鉄",
        lineJa: "5号線東西線",
        peakPercent: 160,
        sectionJa: "木場→門前仲町",
        fiscalYear: 2025,
      },
      {
        stationGroupId: "s2",
        operatorJa: "東急電鉄",
        lineJa: "池上線",
        peakPercent: 130,
        sectionJa: "大崎広小路→五反田",
        fiscalYear: 2025,
      },
    ],
    station_last_train: [
      { stationGroupId: "s2", latest: "00:41", operatorJa: "東京都", lineJa: "新宿線" },
    ],
  });

  it("reports the busiest line and the latest train of the nearest station that has data", async () => {
    const facts = (await areaTransitFacts(pool, ["a"])).get("a");
    expect(facts?.crowding.map((c) => c.peakPercent)).toEqual([160, 130]);
    // s1 has no timetable row, so the fact comes from s2 and says 1 of 2 stations had data.
    expect(facts?.lastTrain).toMatchObject({
      stationJa: "乙",
      latest: "00:41",
      stationsWithData: 1,
      stationsChecked: 2,
    });
    expect(formatAreaTransitFacts(facts)).toMatchObject({
      peak_crowding: { peak_percent: 160 },
      last_train: { latest_departure: "00:41" },
    });
  });

  it("leaves the facts out when the tables are missing, never throws", async () => {
    const broken = {
      query: async () => Promise.reject(new Error('relation "line_crowding" does not exist')),
    } as unknown as DbPool;
    expect((await areaTransitFacts(broken, ["a"])).size).toBe(0);
    expect(formatAreaTransitFacts(undefined)).toBeNull();
  });
});

describe("createComputeRouteFacts", () => {
  it("counts the transfer between two lines and names the busiest one", async () => {
    // origin o --L1--> hub --L2--> dest
    const graphs = buildGraphs([...both("o", "hub", "L1", 10), ...both("hub", "dest", "L2", 10)]);
    const pool = fakePool({
      "FROM public.station_groups": [{ lat: 35.68, lon: 139.76 }],
      locality_samples: [
        {
          localityId: "x",
          sampleNumber: 1,
          lat: 35.7,
          lon: 139.7,
          stations: [{ stationGroupId: "o", walkMinutes: 5, rank: 1 }],
        },
      ],
      "FROM public.rail_lines": [
        { id: "L1", operatorJa: "甲鉄道", lineJa: "一号線", peakPercent: null },
        { id: "L2", operatorJa: "乙鉄道", lineJa: "二号線", peakPercent: 163 },
      ],
    });
    const anchor = {
      id: "anchor_1",
      stationId: "dest",
      tripsPerWeek: 5,
      period: "peak",
    } as unknown as Anchor;
    const facts = (await createComputeRouteFacts({ pool, graphs })([anchor], ["x"])).get("x");
    expect(facts).toHaveLength(1);
    expect(facts?.[0]).toMatchObject({ anchorId: "anchor_1", mode: "transit", transfers: 1 });
    expect(facts?.[0]?.lines.map((l) => l.lineJa)).toEqual(["一号線", "二号線"]);
    expect(facts?.[0]?.lines.map((l) => l.peakPercent)).toEqual([null, 163]);
  });
});
