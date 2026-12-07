// belief.ts: prior, ESS, replay, rejuvenation and summary. Likelihood stubs,
// and SYNTHETIC areas (synthetic-fixtures.ts) for rejuvenation.
import { describe, expect, it } from "vitest";

import {
  AFFLUENCE_INDEX,
  APPETITE_INDEX,
  C_T_INDEX,
  FEATURE_OFFSET,
  effectiveSampleSize,
  logPriorDensity,
  rejuvenate,
  replay,
  samplePrior,
  summarizeBelief,
} from "./belief.js";
import { bindLikelihood } from "./evidence.js";
import { buildAreaContext } from "./features.js";
import { noiseFreeUtilities } from "./recommend.js";
import {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./synthetic-fixtures.js";
import {
  ARCHETYPES,
  FEATURE_KEYS,
  PARAM_COUNT,
  type BoundLikelihood,
  type LoggedEvidence,
} from "./types.js";

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

describe("samplePrior", () => {
  it("is deterministic per seed and a pure rescale in scale", () => {
    const a = samplePrior(100000, 1, { n: 200 });
    const b = samplePrior(100000, 1, { n: 200 });
    const c = samplePrior(200000, 1, { n: 200 });
    expect(Array.from(b.theta)).toEqual(Array.from(a.theta));
    expect(c.theta[C_T_INDEX]! / a.theta[C_T_INDEX]!).toBeCloseTo(2, 9);
  });

  it("puts the c_T median near scale / 133 times the archetype mix", () => {
    const p = samplePrior(100000, 2, { n: 4000 });
    const c = Array.from({ length: p.n }, (_, i) => p.theta[i * PARAM_COUNT + C_T_INDEX]!);
    const m = median(c);
    expect(m).toBeGreaterThan(400);
    expect(m).toBeLessThan(1100);
  });

  it("fixes signs: exposure negative, positives positive, bars either", () => {
    const p = samplePrior(100000, 3, { n: 2000 });
    const col = (k: (typeof FEATURE_KEYS)[number]): number[] =>
      Array.from(
        { length: p.n },
        (_, i) => p.theta[i * PARAM_COUNT + FEATURE_OFFSET + FEATURE_KEYS.indexOf(k)]!,
      );
    expect(col("road_rail_exposure").every((x) => x < 0)).toBe(true);
    expect(col("green_space").every((x) => x > 0)).toBe(true);
    const bars = col("bars");
    expect(bars.some((x) => x > 0) && bars.some((x) => x < 0)).toBe(true);
  });

  it("is deterministic per seed with a layout, and a 2LDK leans family", () => {
    const a = samplePrior(100000, 9, { n: 2000, layoutSqm: 55 });
    const b = samplePrior(100000, 9, { n: 2000, layoutSqm: 55 });
    expect(Array.from(b.theta)).toEqual(Array.from(a.theta));
    expect(Array.from(b.archetype)).toEqual(Array.from(a.archetype));
    const family = ARCHETYPES.indexOf("family");
    expect(a.archetype.filter((k) => k === family).length / a.n).toBeGreaterThan(0.2);
  });

  it("logPriorDensity mirrors the sampler for one weight (sign flip, spike, affluence and appetite)", () => {
    // Given affluence a and appetite g, w / (a g) has the same law for every sample of
    // one archetype. Compare its empirical CDF with the CDF integrated from the
    // density at a = 1.7, g = 0.6 (a KS bound at p = 0.01).
    const p = samplePrior(100000, 10, { n: 20000 });
    const k = ARCHETYPES.indexOf("young_professional");
    const j = FEATURE_OFFSET + FEATURE_KEYS.indexOf("dining");
    const [a, g] = [1.7, 0.6];
    const rows = Array.from({ length: p.n }, (_, i) => i).filter((i) => p.archetype[i] === k);
    const draws = rows.map((i) => {
      const r = i * PARAM_COUNT;
      return (
        (p.theta[r + j]! / (p.theta[r + AFFLUENCE_INDEX]! * p.theta[r + APPETITE_INDEX]!)) * a * g
      );
    });
    const row = rows[0]! * PARAM_COUNT;
    const theta = p.theta.slice(row, row + PARAM_COUNT);
    theta[AFFLUENCE_INDEX] = a;
    theta[APPETITE_INDEX] = g;
    const one = {
      ...p,
      n: 1,
      theta,
      archetype: new Uint8Array([k]),
      weights: new Float64Array([1]),
    };
    const density = (w: number): number => {
      theta[j] = w;
      return Math.exp(logPriorDensity(one, 0));
    };
    // Grid in log|w| (density over w times |w|), negative side from large |w| down, then positive.
    const step = 0.01;
    const logs = Array.from({ length: 2000 }, (_, t) => Math.log(4000) - 12 + t * step);
    const grid = [...logs.map((l) => -Math.exp(l)).reverse(), ...logs.map((l) => Math.exp(l))];
    const mass = grid.map((w) => density(w) * Math.abs(w) * step);
    const total = mass.reduce((x, y) => x + y, 0);
    const sorted = [...draws].sort((x, y) => x - y);
    let cum = 0;
    let idx = 0;
    let ks = 0;
    for (let t = 0; t < grid.length; t++) {
      cum += mass[t]! / total;
      while (idx < sorted.length && sorted[idx]! <= grid[t]!) idx++;
      ks = Math.max(ks, Math.abs(cum - idx / sorted.length));
    }
    expect(ks).toBeLessThan(1.63 / Math.sqrt(sorted.length) + 0.005);
    expect(draws.filter((w) => w < 0).length / draws.length).toBeCloseTo(0.1, 1);
  });

  it("starts with uniform weights", () => {
    const p = samplePrior(100000, 4, { n: 100 });
    expect(effectiveSampleSize(p.weights)).toBeCloseTo(100, 9);
  });
});

describe("replay", () => {
  const prior = samplePrior(100000, 5, { n: 300 });
  const halfOut: BoundLikelihood = (_e, b, out) => {
    for (let i = 0; i < b.n; i++) out[i] = i < b.n / 2 ? 1 : 0;
  };
  const item = (id: string): LoggedEvidence => ({
    id,
    type: "direction",
    feature: "bars",
    sign: 1,
    strength: "normal",
  });

  it("with an empty log returns the prior weights", () => {
    expect(Array.from(replay(prior, [], halfOut).weights)).toEqual(Array.from(prior.weights));
  });

  it("applies the epsilon floor: a zero likelihood never zeroes a sample", () => {
    const b = replay(prior, [item("a")], halfOut, 0.05);
    const s = b.weights.reduce((x, y) => x + y, 0);
    expect(s).toBeCloseTo(1, 12);
    expect(b.weights[prior.n - 1]! / b.weights[0]!).toBeCloseTo(0.05, 12);
  });

  it("is independent of log order: canonical id order", () => {
    const a = replay(prior, [item("a"), item("b")], halfOut);
    const b = replay(prior, [item("b"), item("a")], halfOut);
    expect(Array.from(b.weights)).toEqual(Array.from(a.weights));
  });

  it("strength scales the exponent: strong is 1.5", () => {
    const strong = replay(prior, [{ ...item("a"), strength: "strong" }], halfOut, 0.05);
    expect(strong.weights[prior.n - 1]! / strong.weights[0]!).toBeCloseTo(Math.pow(0.05, 1.5), 12);
  });
});

describe("rejuvenate", () => {
  const areas = syntheticAreas(60);
  const profile = syntheticProfile();
  const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, profile, syntheticTimes(areas));
  const prior = samplePrior(ctx.scale, 8, { n: 1000 });
  const util = noiseFreeUtilities(prior, ctx, profile);
  const log: LoggedEvidence[] = [
    {
      id: "e1",
      type: "time_tradeoff",
      yen: 5000,
      minutes: 10,
      accept: true,
      strength: "strong",
      source: "tap",
    },
    {
      id: "e2",
      type: "magnitude",
      feature: "green_space",
      tier: "essential",
      strength: "strong",
      source: "tap",
    },
    { id: "e3", type: "direction", feature: "bars", sign: -1, strength: "strong", source: "tap" },
    {
      id: "e4",
      type: "compare_importance",
      more: "dining",
      less: "supermarkets",
      strength: "strong",
      source: "tap",
    },
  ];
  const replayed = replay(prior, log, bindLikelihood(util, ctx, profile));
  const move = () => rejuvenate(replayed, prior, util, log, ctx, profile, 8);

  it("raises ESS from below n / 4 and keeps the pre-move ESS", () => {
    const before = effectiveSampleSize(replayed.weights);
    expect(before).toBeLessThan(prior.n / 4);
    const { belief } = move();
    expect(belief.rejuvenated).toBe(true);
    expect(belief.essBeforeMove).toBeCloseTo(before, 9);
    expect(effectiveSampleSize(belief.weights)).toBeGreaterThan(before);
    expect(summarizeBelief(belief).ess).toBeCloseTo(before, 9);
  });

  it("is deterministic: same seed and log, identical output", () => {
    const a = move();
    const b = move();
    expect(Array.from(b.belief.theta)).toEqual(Array.from(a.belief.theta));
    expect(Array.from(b.belief.archetype)).toEqual(Array.from(a.belief.archetype));
    expect(Array.from(b.util.u)).toEqual(Array.from(a.util.u));
  });
});

describe("summarizeBelief", () => {
  it("reports median and 10-90 range per parameter, shares for yen parameters only", () => {
    const s = summarizeBelief(samplePrior(100000, 6, { n: 1000 }));
    expect(s.params).toHaveLength(PARAM_COUNT);
    for (const p of s.params) {
      expect(p.p10).toBeLessThanOrEqual(p.median);
      expect(p.median).toBeLessThanOrEqual(p.p90);
    }
    expect(s.params.find((p) => p.param === "lambda_b")!.shareOfBudget).toBeNull();
    expect(s.params.find((p) => p.param === "c_t")!.shareOfBudget).not.toBeNull();
    expect(s.lowConfidence).toBe(false);
  });
});
