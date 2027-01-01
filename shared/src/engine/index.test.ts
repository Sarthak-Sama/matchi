import { describe, expect, it } from "vitest";

import { worthAsking } from "./conflict.js";
import { createEngine } from "./index.js";
import { buildAreaContext } from "./features.js";
import {
  SYNTHETIC_PARAMS,
  syntheticAreas,
  syntheticProfile,
  syntheticTimes,
} from "./synthetic-fixtures.js";
import type { HomeVector, LoggedEvidence } from "./types.js";

const areas = syntheticAreas(60);
const times = syntheticTimes(areas);

describe("createEngine", () => {
  it("asks for missing profile facts first", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    const rec = e.recommend();
    expect(rec.nextQuestion).toEqual({ kind: "profile_fact", missing: "anchor" });
    expect(rec.shortlist.length).toBe(5);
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

  it("flags a typed pick among five that contradicts a strong stated preference", () => {
    const e = createEngine(areas, SYNTHETIC_PARAMS, 1);
    e.setProfile(syntheticProfile(), times);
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
    });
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

describe("conflicts that act", () => {
  it('the contradictor ("quiet is essential", then prefers the loud twin) gets clarify_conflict naming the statement, kept on restore', () => {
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

describe("asking about several homes", () => {
  const vector = (house: string): HomeVector => ({
    v: 1,
    house,
    room: `${house}-room`,
    savedYen: 0,
    overBudgetYen: 0,
    onceYen: 0,
    oddYen: 0,
    hours: 10,
    overCapHours: 0,
    sat: Array.from({ length: 20 }, () => 0),
  });
  const likes = (id: string, house: string, over: string[]): LoggedEvidence => ({
    id,
    type: "choose_home",
    strength: "normal",
    chosen: vector(house),
    over: over.map(vector),
  });

  it("clashes only when one was picked over the other", () => {
    const first = likes("e1", "a", ["b", "c"]);
    expect(worthAsking(likes("e2", "d", ["c"]), [first], "e1")).toBe(false);
    expect(worthAsking(likes("e2", "b", ["a"]), [first], "e1")).toBe(true);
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
