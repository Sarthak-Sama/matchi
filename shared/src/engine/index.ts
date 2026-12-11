// createEngine: the stateful wrapper over the pure engine modules
// (docs/plans/engine-spec.md, "Interface, defaults and tests"). The belief is
// always prior x likelihoods of the current log, recomputed, never stored.
import { paramWidths, replay, summarizeBelief } from "./belief.js";
import { checkSurprise, worthAsking, type Conflict } from "./conflict.js";
import { DEFAULTS } from "./defaults.js";
import { bindLikelihood, memoizeLikelihood, validateEvidence } from "./evidence.js";
import { explainCompare, explainWhyNot } from "./explain.js";
import { buildAreaContext, hasTimes, profileLayoutSqm } from "./features.js";
import { withAnchors } from "./firm-limits.js";
import { samplePrior } from "./prior.js";
import { attachNoisy, missingFacts, recommend } from "./recommend.js";
import { rejuvenate } from "./rejuvenate.js";
import { explainRelax } from "./relax.js";
import { noiseFreeUtilities, noisyUtilities } from "./utility.js";
import {
  EvidenceSchema,
  ProfileSchema,
  type AnchorTimes,
  type AreaContext,
  type AreaFeatures,
  type Belief,
  type BoundLikelihood,
  type Engine,
  type Evidence,
  type LoggedEvidence,
  type ModelParams,
  type ObserveResult,
  type Profile,
  type Recommendation,
  type RefusedAnchor,
  type SessionState,
  type UtilityMatrix,
} from "./types.js";

/** Not in the shared lib's typings (no DOM or node types); every runtime this runs in has it. */
declare const structuredClone: <T>(value: T) => T;

/** Evidence types that answer a question the engine asks; each one in the log, tapped or typed, counts as a question asked. Only for items stored before answersQuestion existed. */
const ANSWER_TYPES: ReadonlySet<Evidence["type"]> = new Set([
  "pick_from_set",
  "prefer_area",
  "reject_area",
  "time_tradeoff",
]);

/** What the current profile fixes: the context, the prior samples with their noise-free utilities, and the likelihood bound to them. */
interface Model {
  ctx: AreaContext;
  prior: Belief;
  util: UtilityMatrix;
  likelihood: BoundLikelihood;
  retainLikelihood(log: readonly LoggedEvidence[]): void;
}

/** What the current log adds to the model. */
interface Posterior {
  /** replay(prior, log) before any move: predictive and conflict checks stay on the prior samples. */
  replayed: Belief;
  /** The current belief, rejuvenated when the replay collapsed, and its own noise-free utilities. */
  belief: Belief;
  beliefUtil: UtilityMatrix;
}

type Built = Model &
  Posterior & {
    /** p10-p90 width of each yen parameter under the prior, for informationShare; measured on first use. */
    priorWidths?: Float64Array;
  };

/** Results that depend on the belief, the profile and the conflict; dropped whenever one changes. */
interface Derived {
  noisy?: { k: number; util: UtilityMatrix };
  recommendation?: { k: number; rec: Recommendation };
}

function engineError(code: "unknown_area" | "unknown_evidence_id", message: string): Error {
  return Object.assign(new Error(message), { code });
}

class EngineSession implements Engine {
  private rawProfile: Profile = ProfileSchema.parse({});
  private profile: Profile = this.rawProfile;
  private anchorTimes: AnchorTimes = {};
  private refused: RefusedAnchor[] = [];
  private log: LoggedEvidence[] = [];
  private nextId = 1;
  /** The last observed item, when it surprised the belief and an earlier item explains it. Derived from the log, never stored. */
  private conflict: Conflict | null = null;
  private model: Built | null = null;
  private derived: Derived = {};

  constructor(
    private readonly areas: AreaFeatures[],
    private readonly params: ModelParams,
    private seed: number,
  ) {}

  setProfile(p: Profile, anchorTimes: AnchorTimes) {
    this.applyProfile(p, anchorTimes);
    const { ctx } = this.built();
    let feasibleCount = 0;
    for (let a = 0; a < ctx.feasible.length; a++) feasibleCount += ctx.feasible[a]!;
    return {
      profile: this.profile,
      refusedAnchors: this.refused,
      feasibleCount,
      missing: missingFacts(this.profile, this.params),
    };
  }

  observe(input: Evidence): ObserveResult {
    const m = this.built();
    const parsed = EvidenceSchema.safeParse(input);
    if (!parsed.success)
      return { ok: false, error: { code: "invalid_evidence", message: parsed.error.message } };
    const e = parsed.data;
    const err = validateEvidence(e, m.ctx, this.profile, m.util);
    if (err) return { ok: false, error: err };

    const id = e.id ?? this.newId();
    const others = this.log.filter((x) => x.id !== id); // same id = edit
    const item: LoggedEvidence = { ...e, id };
    const check = this.surpriseOf(m, item, others);
    this.log = [...others, item];
    const { conflictsWith } = check;
    this.conflict =
      conflictsWith !== undefined && worthAsking(item, others, conflictsWith)
        ? { itemId: id, conflictsWith }
        : null;
    this.replayLog(m);
    if (conflictsWith === undefined)
      return { ok: true, id, predictive: check.p, surprising: check.surprising };
    return { ok: true, id, predictive: check.p, surprising: check.surprising, conflictsWith };
  }

  removeEvidence(id: string): void {
    if (!this.log.some((x) => x.id === id)) return;
    const m = this.built();
    this.log = this.log.filter((x) => x.id !== id);
    if (this.conflict && (this.conflict.itemId === id || this.conflict.conflictsWith === id))
      this.conflict = null;
    this.replayLog(m);
  }

  recommend(k = DEFAULTS.shortlistSize): Recommendation {
    const m = this.built();
    if (this.derived.recommendation?.k === k)
      return structuredClone(this.derived.recommendation.rec);
    m.priorWidths ??= paramWidths(m.prior);
    const rec = recommend(m.belief, this.noisyUtil(m, k), m.ctx, this.profile, {
      k,
      questionsAsked: this.questionsAsked(),
      defaults: DEFAULTS,
      log: this.log,
      priorWidths: m.priorWidths,
      conflict: this.conflict,
    });
    if (rec.feasibleCount < k)
      rec.relax = explainRelax(
        this.areas,
        this.params,
        this.profile,
        this.anchorTimes,
        m.belief,
        k,
        m.ctx,
      );
    // Callers get a copy, so they may edit what they are given.
    this.derived.recommendation = { k, rec: structuredClone(rec) };
    return rec;
  }

  whyNot(localityId: string) {
    const m = this.built();
    return explainWhyNot(localityId, m.belief, this.noisyUtil(m), m.ctx, this.profile);
  }

  relax() {
    const m = this.built();
    return explainRelax(
      this.areas,
      this.params,
      this.profile,
      this.anchorTimes,
      m.belief,
      undefined,
      m.ctx,
    );
  }

  compare(a: string, b: string) {
    const m = this.built();
    for (const id of [a, b])
      if (!m.ctx.index.has(id)) throw engineError("unknown_area", `No area with id ${id}`);
    const ia = m.ctx.index.get(a)!;
    const ib = m.ctx.index.get(b)!;
    // The pair's noisy values are the same whichever matrix holds them (per-area seeds), so a pair outside C is drawn alone.
    const shared = this.noisyUtil(m);
    const covered = shared.noisy.areaIdx.includes(ia) && shared.noisy.areaIdx.includes(ib);
    const pairUtil = covered
      ? shared
      : {
          ...m.beliefUtil,
          noisy: noisyUtilities(m.belief, m.ctx, this.profile, this.seed, [ia, ib]),
        };
    return explainCompare(a, b, m.belief, pairUtil, m.ctx, this.profile);
  }

  beliefSummary() {
    return summarizeBelief(this.built().belief, DEFAULTS.essFloor);
  }

  snapshot(): SessionState {
    return {
      profile: this.rawProfile,
      evidence: this.log.map((x) => ({ ...x })),
      seed: this.seed,
      questionsAsked: this.questionsAsked(),
    };
  }

  restore(s: SessionState, anchorTimes: AnchorTimes): void {
    this.seed = s.seed;
    this.log = s.evidence.map((x) => ({ ...x, id: x.id ?? "" }));
    for (const x of this.log) if (!x.id) x.id = this.newId();
    this.applyProfile(s.profile, anchorTimes);
    this.conflict = this.deriveConflict();
    this.derived = {}; // the conflict is part of what recommend reports
  }

  private newId(): string {
    let id: string;
    do id = `e${String(this.nextId++).padStart(4, "0")}`;
    while (this.log.some((x) => x.id === id));
    return id;
  }

  private questionsAsked(): number {
    return this.log.filter((x) => x.answersQuestion ?? ANSWER_TYPES.has(x.type)).length;
  }

  private applyProfile(p: Profile, times: AnchorTimes): void {
    const parsed = ProfileSchema.safeParse(p);
    this.rawProfile = parsed.success ? parsed.data : p;
    this.anchorTimes = times;
    this.refused = [];
    this.profile = withAnchors(this.rawProfile, (a) => {
      if (hasTimes(times, a.id, this.areas.length)) return true;
      this.refused.push({
        anchorId: a.id,
        reason: "no_times",
        message: `No travel times for anchor ${a.label || a.id}; it is ignored`,
      });
      return false;
    });
    this.rebuild();
  }

  /** The model of the current profile. The first build waits for the first use: setProfile and restore, the usual first calls, replace it anyway. */
  private built(): Built {
    return this.model ?? this.rebuild();
  }

  private rebuild(): Built {
    const ctx = buildAreaContext(this.areas, this.params, this.profile, this.anchorTimes);
    const prior = samplePrior(ctx.scale, this.seed, {
      n: DEFAULTS.samples,
      layoutSqm: profileLayoutSqm(this.profile, this.params),
      fitted: this.params.fittedPriors,
    });
    const util = noiseFreeUtilities(prior, ctx, this.profile);
    const memo = memoizeLikelihood(bindLikelihood(util, ctx, this.profile));
    const model: Model = {
      ctx,
      prior,
      util,
      likelihood: memo.likelihood,
      retainLikelihood: memo.retain,
    };
    this.model = { ...model, ...this.posterior(model) };
    return this.model;
  }

  /** Every change of the log goes through here. The only path that rejuvenates; the conflict checks replay without a move. */
  private replayLog(m: Built): void {
    this.model = { ...m, ...this.posterior(m) };
  }

  private posterior(m: Model): Posterior {
    const replayed = replay(m.prior, this.log, m.likelihood);
    const moved = rejuvenate(
      replayed,
      m.prior,
      m.util,
      this.log,
      m.ctx,
      this.profile,
      this.seed,
      m.likelihood,
    );
    m.retainLikelihood(this.log);
    this.derived = {};
    return { replayed, belief: moved.belief, beliefUtil: moved.util };
  }

  /** The noisy matrix over C for the current belief and a shortlist of k; without k, any cached size will do. */
  private noisyUtil(m: Built, k?: number): UtilityMatrix {
    const cached = this.derived.noisy;
    if (cached && (k === undefined || cached.k === k)) return cached.util;
    const size = k ?? DEFAULTS.shortlistSize;
    const util = attachNoisy(m.beliefUtil, m.belief, m.ctx, this.profile, this.seed, size);
    this.derived.noisy = { k: size, util };
    return util;
  }

  private surpriseOf(m: Built, item: LoggedEvidence, others: readonly LoggedEvidence[]) {
    const before =
      others.length === this.log.length ? m.replayed : replay(m.prior, others, m.likelihood);
    return checkSurprise(item, others, before, m.prior, m.likelihood);
  }

  /** The conflict state of the last item in the log, as observe left it. */
  private deriveConflict(): Conflict | null {
    const last = this.log[this.log.length - 1];
    if (!last) return null;
    const others = this.log.slice(0, -1);
    const { conflictsWith } = this.surpriseOf(this.built(), last, others);
    return conflictsWith !== undefined && worthAsking(last, others, conflictsWith)
      ? { itemId: last.id, conflictsWith }
      : null;
  }
}

export function createEngine(areas: AreaFeatures[], params: ModelParams, seed: number): Engine {
  return new EngineSession(areas, params, seed);
}
