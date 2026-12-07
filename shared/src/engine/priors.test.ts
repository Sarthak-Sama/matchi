import { describe, expect, it } from "vitest";

import { AFFLUENCE_INDEX, samplePrior } from "./belief.js";
import { FittedPriorsSchema, HAND_SET_PRIORS, usableFittedPriors } from "./priors.js";
import { ARCHETYPES, PARAM_COUNT } from "./types.js";

const N = 3000;
const familyShare = (b: ReturnType<typeof samplePrior>): number =>
  b.archetype.filter((k) => k === ARCHETYPES.indexOf("family")).length / b.n;

describe("fitted priors", () => {
  it("hand-set priors written out as a fitted file draw exactly the same samples", () => {
    const plain = samplePrior(120_000, 42, { n: N, layoutSqm: 38 });
    const viaFile = samplePrior(120_000, 42, {
      n: N,
      layoutSqm: 38,
      fitted: { ...HAND_SET_PRIORS, fitted: true },
    });
    expect(Array.from(viaFile.theta)).toEqual(Array.from(plain.theta));
    expect(Array.from(viaFile.archetype)).toEqual(Array.from(plain.archetype));
  });

  it("a fitted mix and shifts move the draws they describe", () => {
    const base = samplePrior(120_000, 7, { n: N, layoutSqm: 38 });
    const fitted = samplePrior(120_000, 7, {
      n: N,
      layoutSqm: 38,
      fitted: {
        ...HAND_SET_PRIORS,
        fitted: true,
        mix: { ...HAND_SET_PRIORS.mix, mid: [0.02, 0.02, 0.02, 0.9, 0.04] },
        scaleShift: { affluence: 0.5, appetite: 0, timeValue: 0 },
      },
    });
    expect(familyShare(base)).toBeLessThan(0.15);
    expect(familyShare(fitted)).toBeGreaterThan(0.85);
    // affluence is lognormal(0.5, 0.5): its median rises by e^0.5
    const median = (b: typeof base): number =>
      Array.from({ length: N }, (_, i) => b.theta[i * PARAM_COUNT + AFFLUENCE_INDEX]!).sort(
        (a, c) => a - c,
      )[N / 2]!;
    expect(median(fitted) / median(base)).toBeGreaterThan(1.5);
  });

  it("only a valid, fitted file is usable", () => {
    expect(usableFittedPriors(HAND_SET_PRIORS)).toBeNull(); // fitted: false, below the sample gate
    expect(usableFittedPriors({ ...HAND_SET_PRIORS, fitted: true })).not.toBeNull();
    expect(
      FittedPriorsSchema.safeParse({
        ...HAND_SET_PRIORS,
        fitted: true,
        mix: { ...HAND_SET_PRIORS.mix, mid: [1, 1, 1, 1, 1] },
      }).success,
    ).toBe(false);
    expect(usableFittedPriors({ nonsense: true })).toBeNull();
  });
});
