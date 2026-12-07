import {
  flaggedAreas,
  paramWidths,
  rejuvenate,
  replay,
  samplePrior,
  summarizeBelief,
} from "./belief.js";
import {
  bindLikelihood,
  findConflict,
  pendingWorthy,
  predictive,
  surpriseThreshold,
  validateEvidence,
} from "./evidence.js";
import { explainCompare, explainRelax, explainWhyNot } from "./explain.js";
import { buildAreaContext, hasTimes, profileLayoutSqm, withAnchors } from "./features.js";
import {
  DEFAULTS,
  attachNoisy,
  missingFactsFor,
  noiseFreeUtilities,
  noisyUtilities,
  recommend as recommendFn,
} from "./recommend.js";
import {
  EvidenceSchema,
  ProfileSchema,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type Belief,
  type BoundLikelihood,
  type CreateEngine,
  type Engine,
  type Evidence,
  type LoggedEvidence,
  type ModelParams,
  type Profile,
  type Recommendation,
  type RefusedAnchor,
  type SessionState,
  type UtilityMatrix,
} from "./types.js";

/** Not in the shared lib's typings (no DOM or node types); every runtime this runs in has it. */
declare const structuredClone: <T>(value: T) => T;

/** Fallback for items stored before answersQuestion existed. */
const ANSWER_TYPES: ReadonlySet<Evidence["type"]> = new Set([
  "pick_from_set",
  "prefer_area",
  "reject_area",
  "time_tradeoff",
]);

function engineError(code: "unknown_area" | "unknown_evidence_id", message: string): Error {
  return Object.assign(new Error(message), { code });
}

export const createEngine: CreateEngine = (
  areas: AreaFeatures[],
  params: ModelParams,
  seed: number,
): Engine => {
  let sessionSeed = seed;
  let rawProfile: Profile = ProfileSchema.parse({});
  let profile: Profile = rawProfile;
  let anchorTimes: AnchorTimes = {};
  let refused: RefusedAnchor[] = [];
  let log: LoggedEvidence[] = [];
  let nextId = 1;

  let ctx!: AreaContext;
  let prior!: Belief;
  let util!: UtilityMatrix;
  let priorWidths: Float64Array | undefined;
  let conflict: { itemId: string; conflictsWith: string } | null = null;
  let replayed!: Belief;
  let belief!: Belief;
  let beliefUtil!: UtilityMatrix;
  let version = 0;
  let likelihoodRows = new Map<string, Float64Array>();
  let priorLikelihood!: BoundLikelihood;
  let recommendMemo: { version: number; k: number; rec: Recommendation } | null = null;
  let noisyCache: { version: number; k: number; util: UtilityMatrix } | null = null;

  const newId = (): string => {
    let id: string;
    do id = `e${String(nextId++).padStart(4, "0")}`;
    while (log.some((x) => x.id === id));
    return id;
  };

  /** L_e(theta_i) does not depend on the weights, so an item is computed once per profile. Only for beliefs that share the prior's samples, never the rejuvenated one. */
  const cachedLikelihood = (): BoundLikelihood => {
    const raw = bindLikelihood(util, ctx, profile);
    return (e, b, out) => {
      const key = JSON.stringify(e);
      const row = likelihoodRows.get(key);
      if (row) {
        out.set(row);
        return;
      }
      raw(e, b, out);
      likelihoodRows.set(key, Float64Array.from(out));
    };
  };

  const doReplay = (items: readonly LoggedEvidence[]): Belief =>
    replay(prior, items, priorLikelihood);

  const setBelief = (b: Belief, u: UtilityMatrix): void => {
    belief = b;
    beliefUtil = u;
    version++;
  };

  /** The main replay path, the only one that rejuvenates; the conflict search uses doReplay alone. */
  const replayLog = (): void => {
    replayed = doReplay(log);
    const moved = rejuvenate(
      replayed,
      prior,
      util,
      log,
      ctx,
      profile,
      sessionSeed,
      priorLikelihood,
    );
    setBelief(moved.belief, moved.util);
    const live = new Set(log.map((x) => JSON.stringify(x)));
    for (const key of likelihoodRows.keys()) if (!live.has(key)) likelihoodRows.delete(key);
  };

  const questionsAsked = (): number =>
    log.filter((x) => x.answersQuestion ?? ANSWER_TYPES.has(x.type)).length;

  const noisyUtil = (k?: number): UtilityMatrix => {
    if (noisyCache?.version === version && (k === undefined || noisyCache.k === k)) {
      return noisyCache.util;
    }
    const size = k ?? DEFAULTS.shortlistSize;
    const withNoisy = attachNoisy(beliefUtil, belief, ctx, profile, sessionSeed, size);
    noisyCache = { version, k: size, util: withNoisy };
    return withNoisy;
  };

  let built = false;
  const ready = (): void => {
    if (!built) rebuild();
  };

  const rebuild = (): void => {
    built = true;
    ctx = buildAreaContext(areas, params, profile, anchorTimes);
    prior = samplePrior(ctx.scale, sessionSeed, {
      n: DEFAULTS.samples,
      layoutSqm: profileLayoutSqm(profile, params),
      fitted: params.fittedPriors,
    });
    util = noiseFreeUtilities(prior, ctx, profile);
    priorWidths = undefined;
    likelihoodRows = new Map();
    priorLikelihood = cachedLikelihood();
    version++;
    replayLog();
  };

  const applyProfile = (p: Profile, times: AnchorTimes): void => {
    const parsed = ProfileSchema.safeParse(p);
    rawProfile = parsed.success ? parsed.data : p;
    anchorTimes = times;
    refused = [];
    profile = withAnchors(rawProfile, (a) => {
      if (hasTimes(times, a.id, areas.length)) return true;
      refused.push({
        anchorId: a.id,
        reason: "no_times",
        message: `No travel times for anchor ${a.label || a.id}; it is ignored`,
      });
      return false;
    });
    rebuild();
  };

  /** Surprise is judged without the lapse floor (epsilon 0): with it p >= eps, and a text pick among 5 (threshold 0.10) could never be surprising. */
  const checkSurprise = (
    item: LoggedEvidence,
    others: readonly LoggedEvidence[],
  ): { p: number; surprising: boolean; conflictsWith: string | undefined } => {
    const before = others.length === log.length ? replayed : doReplay(others);
    const L = new Float64Array(belief.n);
    priorLikelihood(item, before, L);
    const p = predictive(before.weights, L, 0);
    const surprising = p < surpriseThreshold(item);
    const conflictsWith =
      surprising && others.length > 0
        ? findConflict(prior, others, priorLikelihood, L, p)
        : undefined;
    return { p, surprising, conflictsWith };
  };

  const requireArea = (id: string): void => {
    if (!ctx.index.has(id)) throw engineError("unknown_area", `No area with id ${id}`);
  };

  const deriveConflict = (): { itemId: string; conflictsWith: string } | null => {
    const last = log[log.length - 1];
    if (!last) return null;
    const others = log.slice(0, -1);
    const { conflictsWith } = checkSurprise(last, others);
    if (conflictsWith === undefined || !pendingWorthy(last, others, conflictsWith)) return null;
    return { itemId: last.id, conflictsWith };
  };

  const engine: Engine = {
    setProfile(p, times) {
      applyProfile(p, times);
      return {
        profile,
        refusedAnchors: refused,
        feasibleCount: flaggedAreas(ctx.feasible).length,
        missing: missingFactsFor(profile, params),
      };
    },

    observe(input) {
      ready();
      const parsed = EvidenceSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: { code: "invalid_evidence", message: parsed.error.message } };
      }
      const e = parsed.data;
      const err = validateEvidence(e, ctx, profile, util);
      if (err) return { ok: false, error: err };

      const id = e.id ?? newId();
      const others = log.filter((x) => x.id !== id);
      const item: LoggedEvidence = { ...e, id };
      const check = checkSurprise(item, others);
      log = [...others, item];
      const { conflictsWith } = check;
      conflict =
        conflictsWith !== undefined && pendingWorthy(item, others, conflictsWith)
          ? { itemId: id, conflictsWith }
          : null;
      replayLog();
      const result = { ok: true as const, id, predictive: check.p, surprising: check.surprising };
      return conflictsWith !== undefined ? { ...result, conflictsWith } : result;
    },

    removeEvidence(id) {
      if (!log.some((x) => x.id === id)) return;
      ready();
      log = log.filter((x) => x.id !== id);
      if (conflict && (conflict.itemId === id || conflict.conflictsWith === id)) conflict = null;
      replayLog();
    },

    recommend(k = DEFAULTS.shortlistSize) {
      ready();
      if (recommendMemo?.version === version && recommendMemo.k === k) {
        return structuredClone(recommendMemo.rec);
      }
      const rec = recommendFn(belief, noisyUtil(k), ctx, profile, {
        k,
        questionsAsked: questionsAsked(),
        defaults: DEFAULTS,
        log,
        priorWidths: (priorWidths ??= paramWidths(prior)),
        conflict,
      });
      if (rec.feasibleCount < k) rec.relax = explainRelax(ctx, profile, belief, k);
      recommendMemo = { version, k, rec: structuredClone(rec) };
      return rec;
    },

    whyNot(localityId) {
      ready();
      return explainWhyNot(localityId, belief, noisyUtil(), ctx, profile);
    },

    relax() {
      ready();
      return explainRelax(ctx, profile, belief, DEFAULTS.shortlistSize);
    },

    compare(a, b) {
      ready();
      requireArea(a);
      requireArea(b);
      const ia = ctx.index.get(a)!;
      const ib = ctx.index.get(b)!;
      const shared = noisyUtil();
      const covered = shared.noisy.areaIdx.includes(ia) && shared.noisy.areaIdx.includes(ib);
      const pairUtil = covered
        ? shared
        : { ...beliefUtil, noisy: noisyUtilities(belief, ctx, profile, sessionSeed, [ia, ib]) };
      return explainCompare(a, b, belief, pairUtil, ctx, profile);
    },

    beliefSummary() {
      ready();
      return summarizeBelief(belief, DEFAULTS.essFloor);
    },

    snapshot(): SessionState {
      return {
        profile: rawProfile,
        evidence: log.map((x) => ({ ...x })),
        seed: sessionSeed,
        questionsAsked: questionsAsked(),
      };
    },

    restore(s, times) {
      sessionSeed = s.seed;
      log = s.evidence.map((x) => ({ ...x, id: x.id ?? "" }));
      for (const x of log) if (!x.id) x.id = newId();
      applyProfile(s.profile, times);
      conflict = deriveConflict();
      version++;
    },
  };
  return engine;
};

export { DEFAULTS } from "./recommend.js";
