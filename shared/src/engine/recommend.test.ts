import { describe, expect, it } from "vitest";

import { DEFAULTS } from "./defaults.js";
import { samplePrior } from "./prior.js";
import { buildAreaContext } from "./features.js";
import { haversineMeters } from "../domain/geo.js";
import { buildUtilities, greedyShortlist, recommend } from "./recommend.js";
import { noisyUtilities } from "./utility.js";
import {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./synthetic-fixtures.js";
import { FEATURE_KEYS, PARAM_COUNT, type RecommendOptions } from "./types.js";

const areas = syntheticAreas(60);
const times = syntheticTimes(areas);

function recommendOptions(
  opts: Pick<RecommendOptions, "questionsAsked" | "defaults"> & { log?: RecommendOptions["log"] },
): RecommendOptions {
  return { k: 5, priorWidths: new Float64Array(0), conflict: null, ...opts };
}

describe("utilities", () => {
  const profile = syntheticProfile();
  const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, profile, times);
  const belief = samplePrior(ctx.scale, 1, { n: 500 });
  const util = buildUtilities(belief, ctx, profile, 1);

  it("no U for a scorable area is NaN or infinite", () => {
    for (let a = 0; a < util.nAreas; a++) {
      if (!ctx.feasible[a]) continue;
      for (let i = 0; i < util.nSamples; i++)
        expect(Number.isFinite(util.u[i * util.nAreas + a]!)).toBe(true);
    }
  });

  it("noisy block covers C (top 40 plus the greedy shortlist), feasible only, and is reproducible per area", () => {
    expect(util.noisy.areaIdx.length).toBeLessThanOrEqual(40 + 5);
    for (const a of util.noisy.areaIdx) expect(ctx.feasible[a]).toBe(1);
    const a = util.noisy.areaIdx[3]!;
    const alone = noisyUtilities(belief, ctx, profile, 1, [a]);
    const nC = util.noisy.areaIdx.length;
    for (let i = 0; i < 20; i++) expect(alone.u[i]).toBe(util.noisy.u[i * nC + 3]);
  });

  it("greedy returns min(k, |F|) distinct feasible areas", () => {
    const few = new Uint8Array(util.nAreas);
    few[2] = 1;
    few[9] = 1;
    expect(greedyShortlist(util, belief.weights, few, 5).sort()).toEqual([2, 9]);
    expect(new Set(greedyShortlist(util, belief.weights, ctx.feasible, 5)).size).toBe(5);
  });

  it("recommend returns an ordered shortlist with breakdowns that sum to total", () => {
    const rec = recommend(
      belief,
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 0, defaults: DEFAULTS }),
    );
    expect(rec.shortlist).toHaveLength(5);
    for (let r = 1; r < rec.shortlist.length; r++)
      expect(rec.shortlist[r - 1]!.pBest).toBeGreaterThanOrEqual(rec.shortlist[r]!.pBest);
    for (const s of rec.shortlist) {
      const b = s.breakdown;
      const sum =
        b.rent +
        b.timeCost +
        b.budgetPenalty +
        b.capPenalty +
        FEATURE_KEYS.reduce((t, k) => t + b.features[k], 0);
      expect(sum).toBeCloseTo(b.total, 6);
      expect(s.regretYen).toBeGreaterThanOrEqual(0);
    }
    expect(rec.riskYen).toBeGreaterThanOrEqual(0);
    expect(rec.ess).toBeCloseTo(belief.n, 6);
  });

  it("stops when the best question is worth less than minEvoiShare of scale, unless ESS is below the floor", () => {
    const nothingWorthAsking = { ...DEFAULTS, minEvoiShare: 1e9 };
    const r = recommend(
      belief,
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 0, defaults: nothingWorthAsking }),
    );
    expect(r.shouldStop).toBe(true);
    expect(r.stopReason).toBe("nothing_left_to_learn");
    expect(r.nextQuestion).toBeNull();
    // All weight on one sample: ESS 1 is below the floor, so the EVOI stop does not apply.
    const w = new Float64Array(belief.n);
    w[0] = 1;
    const peaked = recommend(
      { ...belief, weights: w },
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 1, defaults: nothingWorthAsking }),
    );
    expect(peaked.shouldStop).toBe(false);
    expect(peaked.nextQuestion).not.toBeNull();
  });

  it("asks the highest-EVOI question and never repeats a pair already in the log", () => {
    const keepAsking = { ...DEFAULTS, minEvoiShare: -1 };
    const feasibleIds = new Set(
      ctx.areas.filter((_, a) => ctx.feasible[a]).map((x) => x.locality_id),
    );
    const r = recommend(
      belief,
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 1, defaults: keepAsking }),
    );
    const q = r.nextQuestion;
    expect(q?.kind === "pair" || q?.kind === "time_tradeoff").toBe(true);
    if (q?.kind === "pair") {
      expect(q.evoiYen).toBeGreaterThanOrEqual(0);
      expect(q.a).not.toBe(q.b);
      expect(feasibleIds.has(q.a) && feasibleIds.has(q.b)).toBe(true);
      const log = [{ type: "prefer_area" as const, a: q.b, b: q.a, strength: "normal" as const }];
      const again = recommend(
        belief,
        util,
        ctx,
        profile,
        recommendOptions({ questionsAsked: 1, defaults: keepAsking, log }),
      );
      const next = again.nextQuestion;
      expect(
        next?.kind === "pair" && [next.a, next.b].sort().join() === [q.a, q.b].sort().join(),
      ).toBe(false);
    } else if (q?.kind === "time_tradeoff") {
      expect(q.evoiYen).toBeGreaterThanOrEqual(0);
      expect(q.yen).toBeGreaterThan(0);
    }
  });

  it("stops when no question can be formed (one feasible area)", () => {
    const one = new Uint8Array(util.nAreas);
    one[ctx.areas.findIndex((_, a) => ctx.feasible[a])] = 1;
    const r = recommend(
      belief,
      util,
      { ...ctx, feasible: one },
      profile,
      recommendOptions({ questionsAsked: 0, defaults: DEFAULTS }),
    );
    expect(r.shortlist).toHaveLength(1);
    expect(r.shouldStop).toBe(true);
    expect(r.nextQuestion).toBeNull();
  });

  it("asks the shortlist first, then by EVOI, while a question is worth asking", () => {
    const keepAsking = { ...DEFAULTS, minEvoiShare: -1 };
    const first = recommend(
      belief,
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 0, defaults: keepAsking }),
    );
    expect(first.nextQuestion?.kind).toBe("pick_from_shortlist");
    const second = recommend(
      belief,
      util,
      ctx,
      profile,
      recommendOptions({ questionsAsked: 1, defaults: keepAsking }),
    );
    expect(["pair", "time_tradeoff"]).toContain(second.nextQuestion?.kind);
  });
});

describe("correlated rent noise", () => {
  it("two areas in one ward correlate at rho_w = 0.5; areas in different wards do not", () => {
    const profile = syntheticProfile({ budget: undefined });
    const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, profile, times);
    const belief = {
      ...samplePrior(ctx.scale, 1, { n: 4000 }),
      theta: new Float64Array(4000 * PARAM_COUNT),
    };
    const cols = [0, 3, 1];
    const noisy = noisyUtilities(belief, ctx, profile, 5, cols);
    const z = cols.map((_, c) =>
      Array.from({ length: belief.n }, (_, i) => Math.log(-noisy.u[i * cols.length + c]!)),
    );
    expect(Math.abs(correlation(z[0]!, z[1]!) - 0.5)).toBeLessThan(0.05);
    expect(Math.abs(correlation(z[0]!, z[2]!))).toBeLessThan(0.05);
  });
});

function correlation(x: number[], y: number[]): number {
  const mx = x.reduce((s, v) => s + v, 0) / x.length;
  const my = y.reduce((s, v) => s + v, 0) / y.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i]! - mx) * (y[i]! - my);
    sxx += (x[i]! - mx) ** 2;
    syy += (y[i]! - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

describe("diversity", () => {
  it("similarNearby names a near-identical neighbour; pareto ids are feasible areas", () => {
    const profile = syntheticProfile();
    const first = areas.slice();
    const t0 = syntheticTimes(first);
    const ctx0 = buildAreaContext(first, SYNTHETIC_PARAMS, profile, t0);
    const b0 = samplePrior(ctx0.scale, 1, { n: 500 });
    const top = recommend(
      b0,
      buildUtilities(b0, ctx0, profile, 1),
      ctx0,
      profile,
      recommendOptions({ questionsAsked: 0, defaults: DEFAULTS }),
    ).shortlist[0]!;
    const src = first.find((a) => a.locality_id === top.localityId)!;
    const withTwin = [...first, { ...src, locality_id: "syn-twin", lat: src.lat + 0.002 }];
    const times2 = { work: [...t0.work!, t0.work![first.indexOf(src)]!] };
    const ctx = buildAreaContext(withTwin, SYNTHETIC_PARAMS, profile, times2);
    const belief = samplePrior(ctx.scale, 1, { n: 500 });
    const rec = recommend(
      belief,
      buildUtilities(belief, ctx, profile, 1),
      ctx,
      profile,
      recommendOptions({ questionsAsked: 0, defaults: DEFAULTS }),
    );

    const counterpart = new Map([
      [src.locality_id, "syn-twin"],
      ["syn-twin", src.locality_id],
    ]);
    const item = rec.shortlist.find((s) => counterpart.has(s.localityId))!;
    expect(item.similarNearby).toContain(counterpart.get(item.localityId));
    for (const s of rec.shortlist) {
      for (const id of s.similarNearby ?? []) {
        const other = withTwin[ctx.index.get(id)!]!;
        expect(ctx.feasible[ctx.index.get(id)!]).toBe(1);
        expect(haversineMeters(s.lat, s.lon, other.lat, other.lon)).toBeLessThanOrEqual(1500);
      }
    }
    for (const id of Object.values(rec.pareto))
      expect(id === null || ctx.feasible[ctx.index.get(id)!] === 1).toBe(true);
    expect(rec.pareto.balanced).not.toBeNull();
    expect(rec.shortlist.map((s) => s.localityId)).not.toContain(rec.pareto.balanced);
  });
});
