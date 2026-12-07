// createEngine: the stateful wrapper over the pure engine modules
// (docs/plans/engine-spec.md, "Interface, defaults and tests"). The belief is
// always prior x likelihoods of the current log, recomputed, never stored.
import {
  itemLogLikelihoods,
  paramWidths,
  rejuvenate,
  replay,
  samplePrior,
  summarizeBelief,
  weightsFromLogLikelihood,
} from "./belief.js";
import { bindLikelihood, predictive, surpriseThreshold, validateEvidence } from "./evidence.js";
import { explainCompare, explainRelax, explainWhyNot } from "./explain.js";
import { buildAreaContext, withAnchors } from "./features.js";
import {
  DEFAULTS,
  attachNoisy,
  missingFacts,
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
  type CreateEngine,
  type Engine,
  type Evidence,
  type Likelihood,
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

/** Evidence types that answer a question the engine asks; each one in the log, tapped or typed, counts as a question asked. Only for items stored before answersQuestion existed (R12). */
const ANSWER_TYPES: ReadonlySet<Evidence["type"]> = new Set([
  "pick_from_set",
  "prefer_area",
  "reject_area",
  "time_tradeoff",
]);

/** R14: a conflict must raise the item's predictive by at least this share of it to be named (noise in the replay is not a conflict). */
const MIN_CONFLICT_GAIN = 0.1;

/**
 * Whether a conflict is put to the person (clarify_conflict). Not when either
 * item is weak: weakening is how a resolution is recorded, so a resolved pair
 * is never asked about again, including after a restore.
 */
function pendingWorthy(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  conflictsWith: string,
): boolean {
  const other = others.find((x) => x.id === conflictsWith);
  return item.strength !== "weak" && other !== undefined && other.strength !== "weak";
}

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
  /** Noise-free utilities of the prior samples; every replay reads these. */
  let util!: UtilityMatrix;
  /** R16: p10-p90 width of each yen parameter under the prior, for informationShare; measured on first use. */
  let priorWidths: Float64Array | undefined;
  /** R14: the last observed item, when it surprised the belief and an earlier item explains it. Derived from the log, never stored. */
  let conflict: { itemId: string; conflictsWith: string } | null = null;
  /** replay(prior, log) before any move: predictive and conflict checks stay on the prior samples. */
  let replayed!: Belief;
  /** The current belief, rejuvenated when the replay collapsed (R1), and its own noise-free utilities. */
  let belief!: Belief;
  let beliefUtil!: UtilityMatrix;
  // R5: the noisy matrix over C is built on first use and kept until the
  // belief, the profile or the shortlist size changes.
  let beliefVersion = 0;
  let profileVersion = 0;
  let likelihoodRows = new Map<string, Float64Array>();
  let priorLikelihood!: Likelihood;
  /** R11: the last recommendation, for the same profile, belief and k. Callers get a copy, so they may edit what they are given. */
  let recommendMemo: { key: string; rec: Recommendation } | null = null;
  let noisyCache: { versions: string; k: number; util: UtilityMatrix } | null = null;

  const newId = (): string => {
    let id: string;
    do id = `e${String(nextId++).padStart(4, "0")}`;
    while (log.some((x) => x.id === id));
    return id;
  };

  /**
   * R11: the likelihood bound to the prior samples, remembering each item's
   * row. L_e(theta_i) does not depend on the weights, so an item is computed
   * once per profile, not once per replay. Only for beliefs that share the
   * prior's samples (the prior and its replays), never the rejuvenated one.
   */
  const cachedLikelihood = (): Likelihood => {
    const raw = bindLikelihood(util, ctx, profile);
    return (e, b, u, c, p, out) => {
      const key = JSON.stringify(e);
      const row = likelihoodRows.get(key);
      if (!row) {
        raw(e, b, u, c, p, out);
        likelihoodRows.set(key, Float64Array.from(out));
      } else out.set(row);
    };
  };

  const doReplay = (items: readonly LoggedEvidence[]): Belief =>
    replay(prior, items, priorLikelihood);

  /** Every change of the current belief goes through here, so the noisy cache sees it. */
  const setBelief = (b: Belief, u: UtilityMatrix): void => {
    belief = b;
    beliefUtil = u;
    beliefVersion++;
  };

  /** The main replay path, the only one that rejuvenates (R1); the conflict loop uses doReplay alone. */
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

  /** util with the noisy matrix over C for the current belief and a shortlist of k; without k, any cached size will do. */
  const noisyUtil = (k?: number): UtilityMatrix => {
    const versions = `${profileVersion}:${beliefVersion}`;
    const fresh = noisyCache?.versions === versions && (k === undefined || noisyCache.k === k);
    if (!fresh || !noisyCache) {
      const size = k ?? DEFAULTS.shortlistSize;
      noisyCache = {
        versions,
        k: size,
        util: attachNoisy(beliefUtil, belief, ctx, profile, sessionSeed, size),
      };
    }
    return noisyCache.util;
  };

  // The first build waits for the first use: setProfile and restore, the usual first calls, replace it anyway (R11).
  let built = false;
  const ready = (): void => {
    if (!built) rebuild();
  };

  const rebuild = (): void => {
    built = true;
    ctx = buildAreaContext(areas, params, profile, anchorTimes);
    const layoutSqm =
      profile.layout !== undefined ? params.layoutAreaSqm[profile.layout] : undefined;
    prior = samplePrior(ctx.scale, sessionSeed, DEFAULTS.samples, layoutSqm, params.fittedPriors);
    util = noiseFreeUtilities(prior, ctx, profile);
    priorWidths = undefined;
    likelihoodRows = new Map();
    priorLikelihood = cachedLikelihood();
    profileVersion++;
    replayLog();
  };

  const applyProfile = (p: Profile, times: AnchorTimes): void => {
    const parsed = ProfileSchema.safeParse(p);
    rawProfile = parsed.success ? parsed.data : p;
    anchorTimes = times;
    refused = [];
    profile = withAnchors(rawProfile, (a) => {
      const v = Object.prototype.hasOwnProperty.call(times, a.id) ? times[a.id] : undefined;
      if (v && v.length === areas.length) return true;
      refused.push({
        anchorId: a.id,
        reason: "no_times",
        message: `No travel times for anchor ${a.label || a.id}; it is ignored`,
      });
      return false;
    });
    rebuild();
  };

  const feasibleCount = (): number => {
    let c = 0;
    for (let a = 0; a < ctx.feasible.length; a++) c += ctx.feasible[a]!;
    return c;
  };

  /**
   * Predictive of `item` given `others` and whether it is surprising. Surprise
   * is judged without the lapse floor (epsilon 0): with it, p >= eps, and a
   * text pick among 5 (threshold 0.10) could never be surprising (R4).
   * Epsilon still governs how far the belief moves, in replay.
   */
  const checkSurprise = (
    item: LoggedEvidence,
    others: readonly LoggedEvidence[],
  ): { p: number; surprising: boolean; conflictsWith?: string } => {
    const before = others.length === log.length ? replayed : doReplay(others);
    const L = new Float64Array(belief.n);
    priorLikelihood(item, before, util, ctx, profile, L);
    const p = predictive(before.weights, L, 0);
    const surprising = p < surpriseThreshold(item);
    const conflictsWith = surprising && others.length > 0 ? findConflict(others, L, p) : undefined;
    return conflictsWith !== undefined ? { p, surprising, conflictsWith } : { p, surprising };
  };

  /**
   * R14: the earlier item whose removal most raises the surprising item's
   * predictive. Under the correlated prior (R7/R8) one item alone may not
   * explain it: an absolute "quiet is essential" also lifts affluence and
   * appetite, and a second statement in the same direction keeps the belief
   * where it was when the first is dropped. So pairs are scored too, and the
   * best pair names the member whose own removal gains more.
   */
  const findConflict = (
    others: readonly LoggedEvidence[],
    L: Float64Array,
    p: number,
  ): string | undefined => {
    const rows = itemLogLikelihoods(prior, others, priorLikelihood);
    const total = new Float64Array(prior.n);
    for (const row of rows) for (let i = 0; i < prior.n; i++) total[i] = total[i]! + row[i]!;
    const without = (drop: readonly number[]): number => {
      const logLik = total.slice();
      for (const d of drop) for (let i = 0; i < prior.n; i++) logLik[i] = logLik[i]! - rows[d]![i]!;
      return predictive(weightsFromLogLikelihood(prior, logLik), L, 0) - p;
    };
    const single = rows.map((_, o) => without([o]));
    let best = -1;
    let bestGain = MIN_CONFLICT_GAIN * p;
    single.forEach((g, o) => {
      if (g > bestGain) [best, bestGain] = [o, g];
    });
    for (let x = 0; x < rows.length; x++) {
      for (let y = x + 1; y < rows.length; y++) {
        const g = without([x, y]);
        if (g > bestGain) [best, bestGain] = [single[x]! >= single[y]! ? x : y, g];
      }
    }
    return best >= 0 ? others[best]!.id : undefined;
  };

  const requireArea = (id: string): void => {
    if (!ctx.index.has(id)) throw engineError("unknown_area", `No area with id ${id}`);
  };

  /** R14 on restore: the conflict state of the last item in the log, as observe left it. */
  const deriveConflict = (): { itemId: string; conflictsWith: string } | null => {
    const last = log[log.length - 1];
    if (!last) return null;
    const others = log.slice(0, -1);
    const { conflictsWith } = checkSurprise(last, others);
    return conflictsWith !== undefined && pendingWorthy(last, others, conflictsWith)
      ? { itemId: last.id, conflictsWith }
      : null;
  };

  const engine: Engine = {
    setProfile(p, times) {
      applyProfile(p, times);
      return {
        profile,
        refusedAnchors: refused,
        feasibleCount: feasibleCount(),
        missing: missingFacts(profile, params),
      };
    },

    observe(input) {
      ready();
      const parsed = EvidenceSchema.safeParse(input);
      if (!parsed.success)
        return { ok: false, error: { code: "invalid_evidence", message: parsed.error.message } };
      const e = parsed.data;
      const err = validateEvidence(e, ctx, profile, util);
      if (err) return { ok: false, error: err };

      const id = e.id ?? newId();
      const others = log.filter((x) => x.id !== id); // same id = edit
      const item: LoggedEvidence = { ...e, id };
      const check = checkSurprise(item, others);
      log = [...others, item];
      conflict =
        check.conflictsWith !== undefined && pendingWorthy(item, others, check.conflictsWith)
          ? { itemId: id, conflictsWith: check.conflictsWith }
          : null;
      replayLog();
      return check.conflictsWith !== undefined
        ? {
            ok: true,
            id,
            predictive: check.p,
            surprising: check.surprising,
            conflictsWith: check.conflictsWith,
          }
        : { ok: true, id, predictive: check.p, surprising: check.surprising };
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
      const key = `${profileVersion}:${beliefVersion}:${k}`;
      if (recommendMemo?.key === key) return structuredClone(recommendMemo.rec);
      const rec = recommendFn(belief, noisyUtil(k), ctx, profile, {
        k,
        questionsAsked: questionsAsked(),
        defaults: DEFAULTS,
        log,
        priorWidths: (priorWidths ??= paramWidths(prior)),
        conflict,
      });
      if (rec.feasibleCount < k)
        rec.relax = explainRelax(areas, params, profile, anchorTimes, belief, sessionSeed, k, ctx);
      recommendMemo = { key, rec: structuredClone(rec) };
      return rec;
    },

    whyNot(localityId) {
      ready();
      return explainWhyNot(localityId, belief, noisyUtil(), ctx, profile);
    },

    relax() {
      ready();
      return explainRelax(areas, params, profile, anchorTimes, belief, sessionSeed, undefined, ctx);
    },

    compare(a, b) {
      ready();
      requireArea(a);
      requireArea(b);
      const ia = ctx.index.get(a)!;
      const ib = ctx.index.get(b)!;
      // The pair's noisy values are the same whichever matrix holds them (per-area seeds), so a pair outside C is drawn alone.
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
      beliefVersion++; // the conflict is part of what recommend reports
    },
  };
  return engine;
};

export { DEFAULTS } from "./recommend.js";
