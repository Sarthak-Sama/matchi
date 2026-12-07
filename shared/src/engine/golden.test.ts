// Golden shortlists on a frozen REAL extract: 80 localities across 23 wards of
// the local database, their model params and travel times from two central
// anchors (fixtures/real-80.json, written by scripts/src/eval/freeze-fixture.ts).
// A change in these values is a change in what the engine recommends for real
// data: review it, then update the expectations on purpose.
// Rents here are market-level: the fixture was frozen after the ward market factor
// reached locality_metrics, and the formula applies LAYOUT_RENT_FACTOR.
import { describe, expect, it } from "vitest";

import fixture from "./fixtures/real-80.json" with { type: "json" };
import { createEngine } from "./index.js";
import type { AreaFeatures, Evidence, ModelParams, Profile } from "./types.js";

const areas = fixture.areas as unknown as AreaFeatures[];
const params = fixture.params as unknown as ModelParams;
const times = fixture.times as Record<string, number[]>;

const anchor = (id: string, tripsPerWeek = 5): Profile["anchors"][number] => ({
  id,
  label: id,
  tripsPerWeek,
  period: "peak",
});

interface Case {
  profile: Profile;
  evidence: Evidence[];
}

/** Top five ids and their modelled rents rounded to 1,000 yen. */
function golden({ profile, evidence }: Case): { ids: string[]; rentK: number[] } {
  const engine = createEngine(areas, params, 42);
  engine.setProfile(profile, times);
  for (const e of evidence) expect(engine.observe(e).ok).toBe(true);
  const top = engine.recommend(5).shortlist;
  return { ids: top.map((s) => s.localityId), rentK: top.map((s) => Math.round(s.rentYen / 1000)) };
}

const tap = { strength: "normal", source: "tap" } as const;

interface GoldenCase extends Case {
  expected: { ids: string[]; rentK: number[] };
}

const CASES: Record<string, GoldenCase> = {
  "Shinjuku commuter, 1K, no answers": {
    profile: {
      anchors: [anchor("shinjuku")],
      layout: "1K",
      budget: { value: 100000, firm: false },
      commuteCap: { value: 45, firm: true },
      enoughMultipliers: {},
    },
    evidence: [],
    expected: {
      ids: [
        "13115:599adb67892e74c3",
        "13115:46cc6b6bd41cead9",
        "13118:7d43938a4b38049e",
        "13104:f265b7eaef82c8e2",
        "13113:e7f9f23532579158",
      ],
      rentK: [107, 105, 114, 147, 165],
    },
  },
  "Tokyo commuter, 1LDK, firm budget, wants green": {
    profile: {
      anchors: [anchor("tokyo")],
      layout: "1LDK",
      budget: { value: 200000, firm: true },
      enoughMultipliers: {},
    },
    evidence: [
      { type: "direction", feature: "green_space", sign: 1, strength: "strong", source: "tap" },
    ],
    expected: {
      ids: [
        "13108:bf02c1e54e65712d",
        "13121:09d732e9eeb54478",
        "13122:ade33a3272d6d308",
        "13122:8c88bc0d9a95175e",
        "13121:e60ca18aa75cddd4",
      ],
      rentK: [176, 141, 144, 137, 143],
    },
  },
  "two anchors, 1DK, firm cap on the second": {
    profile: {
      anchors: [anchor("shinjuku"), { ...anchor("tokyo", 2), cap: { value: 40, firm: true } }],
      layout: "1DK",
      budget: { value: 120000, firm: false },
      enoughMultipliers: {},
    },
    evidence: [{ type: "direction", feature: "bars", sign: 1, ...tap }],
    expected: {
      ids: [
        "13108:bf02c1e54e65712d",
        "13118:7d43938a4b38049e",
        "13108:0dcbc6f114730c6e",
        "13104:f265b7eaef82c8e2",
        "13101:80f091b980dc9d52",
      ],
      rentK: [135, 142, 151, 183, 205],
    },
  },
};

describe("golden shortlists on the frozen real extract", () => {
  it("the fixture is the frozen 80-area extract", () => {
    expect(areas).toHaveLength(80);
    for (const t of Object.values(times)) expect(t).toHaveLength(80);
  });

  for (const [name, c] of Object.entries(CASES)) {
    it(name, () => {
      expect(golden(c)).toEqual(c.expected);
    });
  }
});
