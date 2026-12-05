import { HAND_SET_PRIORS } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { fittedPriorsParam, loadFittedPriors } from "./fitted-priors.js";

const file = (value: unknown) => () => JSON.stringify(value);

describe("fitted priors loader (R15)", () => {
  it("adds nothing without a path, for a missing or broken file, or a fit below its sample gate", () => {
    expect(fittedPriorsParam(undefined)).toEqual({});
    expect(fittedPriorsParam("/definitely/not/there.json")).toEqual({});
    expect(loadFittedPriors("x", () => "{not json")).toBeUndefined();
    expect(loadFittedPriors("x", file(HAND_SET_PRIORS))).toBeUndefined();
  });

  it("loads a fitted file", () => {
    const fitted = { ...HAND_SET_PRIORS, fitted: true, version: "2026-12-05", sessions: 300 };
    expect(loadFittedPriors("x", file(fitted))?.version).toBe("2026-12-05");
  });
});
