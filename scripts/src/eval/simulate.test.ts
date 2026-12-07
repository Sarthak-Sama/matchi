// Tests for the simulation harness. All data is synthetic (the engine's fixtures with an imposed urban/quiet trade-off); no database, no network.
import { describe, expect, it } from "vitest";

import { SYNTHETIC_PARAMS, syntheticAreas, syntheticProfile, syntheticTimes } from "@tokyo/shared";

import { loadFormScoring } from "./form-scoring.js";
import { formatTable, runSimulation, summarise } from "./simulate.js";
import { withUrbanTradeoff } from "./simulate/dataset.js";

function syntheticInput(people: number, questions: number) {
  const areas = withUrbanTradeoff(syntheticAreas(60));
  return {
    areas,
    params: SYNTHETIC_PARAMS,
    anchorTimes: syntheticTimes(areas, "work"),
    profile: syntheticProfile({ commuteCap: { value: 60, firm: true } }),
    people,
    questions,
    seed: 123,
  };
}

describe("summarise", () => {
  it("gives one row per step", () => {
    const rows = summarise([[1, 3], [2]]);
    expect(rows.map((r) => r.questions)).toEqual([0, 1]);
    expect(rows[0]).toMatchObject({ n: 2, medianYen: 2, meanYen: 2 });
  });
});

describe("runSimulation (synthetic data)", () => {
  it("is deterministic for a seed and produces a well-formed table", async () => {
    const scoring = await loadFormScoring();
    const input = syntheticInput(15, 3);
    const a = runSimulation(scoring, input);
    const b = runSimulation(scoring, input);
    expect(a).toEqual(b);
    expect(a.rows).toHaveLength(4);
    for (const r of a.rows) {
      expect(r.n).toBe(15);
      expect(r.medianYen).toBeGreaterThanOrEqual(0);
      expect(r.p90Yen).toBeGreaterThanOrEqual(r.medianYen);
    }
    expect(a.observeErrors).toBe(0);
    expect(a.skippedPeople).toBe(0);
    expect(formatTable(a).split("\n")).toHaveLength(5);
  }, 60_000);

  it("changes with the seed", async () => {
    const scoring = await loadFormScoring();
    const input = syntheticInput(15, 2);
    const a = runSimulation(scoring, input);
    const b = runSimulation(scoring, { ...input, seed: 124 });
    expect(a.rows.map((r) => r.meanYen)).not.toEqual(b.rows.map((r) => r.meanYen));
  }, 60_000);

  it("answers reduce mean regret on the synthetic trade-off data", async () => {
    const scoring = await loadFormScoring();
    const result = runSimulation(scoring, syntheticInput(30, 4));
    expect(result.rows[4]!.meanYen).toBeLessThanOrEqual(result.rows[0]!.meanYen);
  }, 60_000);
});
