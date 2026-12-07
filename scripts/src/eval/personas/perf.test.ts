import { describe, expect, it } from "vitest";

import { summarisePerf } from "./perf.js";
import type { TurnRecordPayload } from "./turn-records.js";

const record = (modelCalls: TurnRecordPayload["modelCalls"]): TurnRecordPayload => ({
  traceId: "t",
  ms: 1,
  modelCalls,
  outcome: "ok",
  firstGrounding: null,
  finalGrounding: null,
  fallbackUsed: false,
  markupLeaked: false,
});

describe("summarisePerf", () => {
  it("sums tokens over the model calls of a turn and leaves out turns without usage or calls", () => {
    const perf = summarisePerf(
      [1000],
      [
        record([
          { ms: 100, promptTokens: 10, completionTokens: 5 },
          { ms: 200, promptTokens: 20, completionTokens: 5 },
        ]),
        record([{ ms: 50, promptTokens: null, completionTokens: null }]),
        record([]),
      ],
    );
    expect(perf.tokensPerTurn).toEqual({ mean: 40, p95: 40, turns: 1 });
    expect(perf.modelMs).toEqual({ p50: 50, p95: 300 });
  });
});
