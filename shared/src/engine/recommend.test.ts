// recommend.ts and createEngine on SYNTHETIC areas (synthetic-fixtures.ts), not real data.
import { describe, expect, it } from "vitest";

import { samplePrior } from "./belief.js";
import { buildAreaContext } from "./features.js";
import { haversineMeters } from "../domain/geo.js";
import { createEngine } from "./index.js";
import {
  buildUtilities,
  greedyShortlist,
  noisyUtilities,
  recommend,
  DEFAULTS,
} from "./recommend.js";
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

  it("P8: stops when no question can be formed (one feasible area)", () => {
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
    // Zero parameters: u = -rent, so log(-u) is the rent's log noise.
    const belief = {
      ...samplePrior(ctx.scale, 1, { n: 4000 }),
      theta: new Float64Array(4000 * PARAM_COUNT),
    };
    const cols = [0, 3, 1]; // syntheticAreas: ward = i % 3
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

describe("createEngine", () => {
  it("asks for missing profile facts first", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    const rec = e.recommend();
    expect(rec.nextQuestion).toEqual({ kind: "profile_fact", missing: "anchor" });
    expect(rec.shortlist.length).toBe(5); // no anchor: rent and amenities only
  });

  it("refuses an anchor without times and ignores it", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    const p = syntheticProfile();
    const r = e.setProfile(
      {
        ...p,
        anchors: [...p.anchors, { id: "gym", label: "Gym", tripsPerWeek: 2, period: "peak" }],
      },
      times,
    );
    expect(r.refusedAnchors.map((x) => x.reason)).toEqual(["no_times"]);
    expect(r.profile.anchors).toHaveLength(1);
    expect(r.missing).toEqual([]);
  });

  it("drops the main commute cap with a refused first anchor", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    const p = syntheticProfile({ commuteCap: { value: 20, firm: true } });
    const gym = { id: "gym", label: "Gym", tripsPerWeek: 2, period: "peak" as const };
    const r = e.setProfile({ ...p, anchors: [gym, ...p.anchors] }, times);
    expect(r.refusedAnchors.map((x) => x.anchorId)).toEqual(["gym"]);
    expect(r.profile.anchors.map((a) => a.id)).toEqual(["work"]);
    expect(r.profile.commuteCap).toBeUndefined();
    expect(e.setProfile(p, times).profile.commuteCap).toEqual({ value: 20, firm: true });
  });

  it("rejects malformed evidence and unknown areas without applying them", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    e.setProfile(syntheticProfile(), times);
    const before = e.beliefSummary();
    expect(e.observe({ type: "nope" } as never)).toMatchObject({
      ok: false,
      error: { code: "invalid_evidence" },
    });
    expect(e.observe({ type: "like_area", area: "missing", strength: "normal" })).toMatchObject({
      ok: false,
      error: { code: "unknown_area" },
    });
    expect(e.beliefSummary()).toEqual(before);
    expect(e.snapshot().evidence).toHaveLength(0);
  });

  it("flags a contradiction and names the item it conflicts with", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    e.setProfile(syntheticProfile(), times);
    const first = e.observe({
      type: "direction",
      feature: "bars",
      sign: 1,
      strength: "strong",
      source: "tap",
    });
    e.observe({ type: "direction", feature: "bars", sign: 1, strength: "strong", source: "tap" });
    const r = e.observe({
      type: "direction",
      feature: "bars",
      sign: -1,
      strength: "normal",
      source: "tap",
    });
    expect(r.ok && r.surprising).toBe(true);
    expect(r.ok && first.ok && r.conflictsWith).toBeTruthy();
  });

  it("flags a typed pick among five that contradicts a strong stated preference (the lapse floor does not mask it)", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    e.setProfile(syntheticProfile(), times);
    // The contradictor persona: "quiet matters more than dining", then picks the liveliest card.
    // A relative statement: an absolute "essential" also lifts affluence and appetite, and with them every amenity weight.
    const quiet = e.observe({
      type: "compare_importance",
      more: "residential_calm",
      less: "dining",
      strength: "strong",
    });
    e.observe({ type: "direction", feature: "residential_calm", sign: 1, strength: "strong" });
    const set = e.recommend().shortlist;
    const calm = (x: (typeof set)[number]): number =>
      x.breakdown.features.residential_calm + x.breakdown.features.road_rail_exposure;
    const lively = set.reduce((lo, x) => (calm(x) < calm(lo) ? x : lo));
    const r = e.observe({
      type: "pick_from_set",
      chosen: lively.localityId,
      set: set.map((x) => x.localityId),
      strength: "normal",
    });
    expect(set).toHaveLength(5);
    expect(r).toMatchObject({ ok: true, surprising: true });
    expect(r.ok && quiet.ok && r.conflictsWith).toBeTruthy();
  });

  it("snapshot and restore reproduce the recommendation, relax and whyNot of an engine fed incrementally", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 3);
    e.setProfile(
      syntheticProfile({
        budget: { value: 40000, firm: true },
        commuteCap: { value: 25, firm: true },
      }),
      times,
    );
    const ids = areas.map((a) => a.locality_id);
    e.observe({ type: "magnitude", feature: "green_space", tier: "essential", strength: "normal" });
    e.observe({
      type: "pick_from_set",
      chosen: ids[4]!,
      set: [ids[4]!, ids[5]!],
      strength: "normal",
    });
    const liked = e.observe({
      type: "like_area",
      area: ids[9]!,
      strength: "strong",
      source: "tap",
    });
    for (let q = 10; q < 16; q++)
      e.observe({
        type: "prefer_area",
        a: ids[q]!,
        b: ids[q + 8]!,
        strength: "strong",
        source: "tap",
      });
    e.observe({
      type: "dislike_area",
      area: ids[9]!,
      id: liked.ok ? liked.id : undefined,
      strength: "normal",
    }); // an edit reuses the id
    e.removeEvidence("e0002");
    const snap = JSON.parse(JSON.stringify(e.snapshot()));
    const f = createEngine(areas, SYNTHETIC_PARAMS, 999);
    f.restore(snap, times);
    const rec = e.recommend();
    const fresh = f.recommend();
    expect(fresh.shortlist.map((x) => x.localityId)).toEqual(
      rec.shortlist.map((x) => x.localityId),
    );
    rec.shortlist.forEach((x, i) => expect(fresh.shortlist[i]!.pBest).toBeCloseTo(x.pBest, 12));
    expect(fresh).toEqual(rec);
    expect(f.relax()).toEqual(e.relax());
    expect(f.whyNot(ids[30]!)).toEqual(e.whyNot(ids[30]!));
    expect(snap.questionsAsked).toBe(6);
  });

  it("stops at the question limit", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 4);
    e.setProfile(syntheticProfile(), times);
    const ids = areas.map((a) => a.locality_id);
    for (let q = 0; q < 6; q++)
      e.observe({ type: "prefer_area", a: ids[q]!, b: ids[q + 10]!, strength: "normal" });
    const rec = e.recommend();
    expect(rec.shouldStop).toBe(true);
    expect(rec.nextQuestion).toBeNull();
  });

  it("runs at real size (937 synthetic areas x 4000 samples) within a few seconds", () => {
    const big = syntheticAreas(937, 21);
    const t0 = Date.now();
    const e = createEngine(big, SYNTHETIC_PARAMS, 5);
    e.setProfile(syntheticProfile(), syntheticTimes(big));
    e.observe({
      type: "pick_from_set",
      chosen: big[0]!.locality_id,
      set: big.slice(0, 5).map((a) => a.locality_id),
      strength: "normal",
    });
    e.observe({ type: "like_area", area: big[7]!.locality_id, strength: "normal" });
    const rec = e.recommend();
    const ms = Date.now() - t0;
    expect(rec.shortlist).toHaveLength(5);
    expect(ms).toBeLessThan(15000);
  }, 30000);
});

describe("two anchors", () => {
  // A firm cap is probabilistic (P(minutes <= cap) >= 0.8 under the travel noise), so the test asserts on areas clearly over or clearly under it.
  const CAP = 30;
  const gym = syntheticTimes(areas, "gym", 23).gym as number[];
  const both = { ...times, gym };
  const profile = syntheticProfile({
    anchors: [
      { id: "work", label: "Office", tripsPerWeek: 5, period: "peak" },
      { id: "gym", label: "Gym", tripsPerWeek: 2, period: "peak", cap: { value: CAP, firm: true } },
    ],
  });

  it("a firm cap on the second anchor excludes areas over it; the first anchor stays uncapped", () => {
    const ctx = buildAreaContext(areas, SYNTHETIC_PARAMS, profile, both);
    const over = gym.map((t, a) => (t >= 1.5 * CAP ? a : -1)).filter((a) => a >= 0);
    const clear = gym.map((t, a) => (t <= 0.6 * CAP ? a : -1)).filter((a) => a >= 0);
    expect(over.length).toBeGreaterThan(5);
    expect(clear.length).toBeGreaterThan(2);
    for (const a of over) expect(ctx.feasible[a]).toBe(0);
    for (const a of clear) expect(ctx.feasible[a]).toBe(1);
    // Far from the office is fine when the gym is near: no cap on anchor 1.
    const farFromWork = times.work!.some((t, a) => (t as number) > 55 && ctx.feasible[a] === 1);
    expect(farFromWork).toBe(true);
  });

  it("the shortlist respects the cap and reports the commute to both anchors", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 8);
    e.setProfile(profile, both);
    const rec = e.recommend();
    expect(rec.shortlist).toHaveLength(5);
    for (const s of rec.shortlist) {
      const a = areas.findIndex((x) => x.locality_id === s.localityId);
      expect(Object.keys(s.commuteMinutesByAnchor)).toEqual(["work", "gym"]);
      expect(s.commuteMinutesByAnchor.work).toBeCloseTo(times.work![a] as number, 6);
      expect(s.commuteMinutesByAnchor.gym).toBeCloseTo(gym[a]!, 6);
      expect(gym[a]!).toBeLessThan(CAP);
    }
  });
});

describe("questions asked", () => {
  const ids = areas.map((a) => a.locality_id);
  const count = (flag: boolean | undefined): number => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 3);
    e.setProfile(syntheticProfile(), times);
    e.observe({
      type: "prefer_area",
      a: ids[1]!,
      b: ids[2]!,
      strength: "normal",
      ...(flag === undefined ? {} : { answersQuestion: flag }),
    });
    return e.snapshot().questionsAsked;
  };

  it("answersQuestion decides; absent falls back to the type rule", () => {
    expect(count(false)).toBe(0);
    expect(count(true)).toBe(1);
    expect(count(undefined)).toBe(1);
  });
});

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
    // A twin 200 m from the top pick, same features and travel time: the same expected value.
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

describe("conflicts that act", () => {
  it('the contradictor ("quiet is essential", then prefers the loud twin) gets clarify_conflict naming the statement, kept on restore', () => {
    // Two areas alike but for calm, at the same commute.
    const calm = { ...areas[6]!, residential_zoning_share: 1, road_rail_exposure_share: 0 };
    const loud = {
      ...areas[6]!,
      locality_id: "loud-twin",
      residential_zoning_share: 0,
      road_rail_exposure_share: 0.8,
    };
    const all = [...areas.slice(0, 6), calm, ...areas.slice(7), loud];
    const t = { work: [...(times.work as number[]), (times.work as number[])[6]!] };
    const e = createEngine(all, SYNTHETIC_PARAMS, 1);
    e.setProfile(syntheticProfile(), t);
    const quiet = e.observe({
      type: "magnitude",
      feature: "residential_calm",
      tier: "essential",
      strength: "strong",
    });
    e.observe({ type: "direction", feature: "residential_calm", sign: 1, strength: "strong" });
    const r = e.observe({
      type: "prefer_area",
      a: "loud-twin",
      b: calm.locality_id,
      strength: "normal",
    });
    expect(r).toMatchObject({ ok: true, surprising: true });
    const expected = {
      kind: "clarify_conflict",
      itemId: r.ok ? r.id : "",
      conflictsWith: quiet.ok ? quiet.id : "",
    };
    expect(e.recommend().nextQuestion).toEqual(expected);
    const f = createEngine(all, SYNTHETIC_PARAMS, 1);
    f.restore(JSON.parse(JSON.stringify(e.snapshot())), t);
    expect(f.recommend().nextQuestion).toEqual(expected);
    e.removeEvidence(expected.conflictsWith);
    expect(e.recommend().nextQuestion?.kind).not.toBe("clarify_conflict");
  });
});

describe("uncertainty", () => {
  it("ranges hold the point estimates; zero evidence is prior-driven and tap answers raise informationShare", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 2);
    e.setProfile(syntheticProfile(), times);
    const rec = e.recommend();
    expect(rec.priorDriven).toBe(true);
    for (const x of rec.shortlist) {
      expect(x.rentRange[0]).toBeLessThan(x.rentYen);
      expect(x.rentRange[1]).toBeGreaterThan(x.rentYen);
      expect(x.commuteRange![0]).toBeLessThan(x.commuteMinutes!);
      expect(x.commuteRange![1]).toBeGreaterThan(x.commuteMinutes!);
    }
    const ids = areas.map((a) => a.locality_id);
    for (let q = 0; q < 6; q++)
      e.observe({
        type: "prefer_area",
        a: ids[q]!,
        b: ids[q + 10]!,
        strength: "normal",
        source: "tap",
      });
    expect(e.recommend().informationShare).toBeGreaterThan(rec.informationShare);
    expect(e.recommend().priorDriven).toBe(false);
  });
});
