import { describe, expect, it } from "vitest";

import { diffBaseline, emptyBaseline, updateBaseline } from "./baseline.js";
import type { RunInfo } from "./run-info.js";

describe("diffBaseline", () => {
  const baseline = {
    ...emptyBaseline(["a", "b", "c", "d"]),
    personas: {
      a: { passes: 5, runs: 5 },
      b: { passes: 3, runs: 5 },
      c: { passes: 5, runs: 10 },
      d: { passes: null, runs: null },
    },
  };
  const changes = diffBaseline(baseline, [
    { persona: "a", passes: 0, runs: 5 },
    { persona: "b", passes: 4, runs: 5 },
    { persona: "c", passes: 5, runs: 10 },
    { persona: "d", passes: 5, runs: 5 },
    { persona: "e", passes: 1, runs: 5 },
  ]).map((line) => line.change);

  it("calls a drop worse only when the whole interval is below the old rate", () => {
    expect(changes).toEqual(["worse", "better", "same", "new", "new"]);
  });

  it("keeps the counts of personas the run skipped", () => {
    const info = { gitSha: "abc", model: "m" } as RunInfo;
    const updated = updateBaseline(baseline, info, new Date("2026-01-01T00:00:00Z"), [
      { persona: "a", passes: 4, runs: 5 },
    ]);
    expect(updated.personas["a"]).toEqual({ passes: 4, runs: 5 });
    expect(updated.personas["b"]).toEqual({ passes: 3, runs: 5 });
  });
});
