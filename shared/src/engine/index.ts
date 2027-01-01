import { replay } from "./belief.js";
import { paramWidths, summarizeBelief } from "./belief-summary.js";
import { checkSurprise, worthAsking, type Conflict } from "./conflict.js";
import { DEFAULTS } from "./defaults.js";
import { bindLikelihood, memoizeLikelihood, validateEvidence } from "./evidence.js";
import { explainCompare, explainWhyNot } from "./explain.js";
import { buildAreaContext, hasTimes, profileLayoutSqm } from "./features.js";
import { withAnchors } from "./firm-limits.js";
import { SAVING_MEAN_CHEAP, savingMeanSaid } from "./home-priors.js";
import { createHomeSession } from "./homes/index.js";
import { tasteSurprise } from "./homes/taste-learn.js";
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
  type BeliefSummary,
  type BoundLikelihood,
  type Engine,
  type Evidence,
  type HomeInventory,
  type HomeSession,
  type LoggedEvidence,
  type ModelParams,
  type ObserveResult,
  type Profile,
  type Recommendation,
  type RefusedAnchor,
  type RelaxOption,
  type SessionMode,
  type SessionState,
  type TasteSpace,
  type UtilityMatrix,
} from "./types.js";

// The shared lib has no DOM or node typings; every runtime this runs in provides structuredClone.
declare const structuredClone: <T>(value: T) => T;

const LEGACY_ANSWER_TYPES: ReadonlySet<Evidence["type"]> = new Set([
  "pick_from_set",
  "prefer_area",
  "reject_area",
  "time_tradeoff",
]);

const saysLooks = (item: Evidence | undefined): boolean =>
  item?.type === "pick_style" ||
  item?.type === "style_word" ||
  (item?.type === "reject_home" && item.reason === "looks");

interface Model {
  ctx: AreaContext;
  prior: Belief;
  util: UtilityMatrix;
  likelihood: BoundLikelihood;
  retainLikelihood(log: readonly LoggedEvidence[]): void;
}

interface Posterior {
  replayed: Belief;
  belief: Belief;
  beliefUtil: UtilityMatrix;
}

type Built = Model &
  Posterior & {
    priorWidths?: Float64Array;
  };

interface Derived {
  noisy?: { k: number; util: UtilityMatrix };
  recommendation?: { k: number; rec: Recommendation };
  summary?: BeliefSummary;
  // By inventory: a search that reaches further out asks about two at once.
  homes?: WeakMap<HomeInventory, HomeSession>;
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
  private conflict: Conflict | null = null;
  private model: Built | null = null;
  private derived: Derived = {};
  private mode: SessionMode = "areas";
  private tasteSpace: TasteSpace | null = null;

  constructor(
    private readonly areas: AreaFeatures[],
    private readonly params: ModelParams,
    private seed: number,
  ) {}

  setProfile(profile: Profile, anchorTimes: AnchorTimes) {
    this.applyProfile(profile, anchorTimes);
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
    const model = this.built();
    const parsed = EvidenceSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: { code: "invalid_evidence", message: parsed.error.message } };
    }
    const evidence = parsed.data;
    const error = validateEvidence(evidence, model.ctx, this.profile, model.util);
    if (error) return { ok: false, error };

    const id = evidence.id ?? this.newId();
    const others = this.log.filter((logged) => logged.id !== id);
    const item: LoggedEvidence = { ...evidence, id };
    const check = this.surpriseOf(model, item, others);
    this.log = [...others, item];
    const { conflictsWith } = check;
    this.conflict = this.conflictFor(item, others, conflictsWith);
    this.replayLog(model);
    const result = { ok: true as const, id, predictive: check.p, surprising: check.surprising };
    if (conflictsWith === undefined) return result;
    return { ...result, conflictsWith };
  }

  removeEvidence(id: string): void {
    if (!this.log.some((logged) => logged.id === id)) return;
    const model = this.built();
    this.log = this.log.filter((logged) => logged.id !== id);
    if (this.conflict && (this.conflict.itemId === id || this.conflict.conflictsWith === id)) {
      this.conflict = null;
    }
    this.replayLog(model);
  }

  recommend(k = DEFAULTS.shortlistSize): Recommendation {
    const model = this.built();
    if (this.derived.recommendation?.k === k) {
      return structuredClone(this.derived.recommendation.rec);
    }
    model.priorWidths ??= paramWidths(model.prior);
    const rec = recommend(model.belief, this.noisyUtil(model, k), model.ctx, this.profile, {
      k,
      questionsAsked: this.questionsAsked(),
      defaults: DEFAULTS,
      log: this.log,
      priorWidths: model.priorWidths,
      conflict: this.conflict,
    });
    if (rec.feasibleCount < k) rec.relax = this.explainRelaxation(model, k);
    this.derived.recommendation = { k, rec: structuredClone(rec) };
    if (this.mode === "homes") this.releaseAreas(model);
    return rec;
  }

  whyNot(localityId: string) {
    const model = this.built();
    return explainWhyNot(localityId, model.belief, this.noisyUtil(model), model.ctx, this.profile);
  }

  relax() {
    return this.explainRelaxation(this.built(), undefined);
  }

  compare(a: string, b: string) {
    const model = this.built();
    for (const id of [a, b]) {
      if (!model.ctx.index.has(id)) throw engineError("unknown_area", `No area with id ${id}`);
    }
    const indexA = model.ctx.index.get(a)!;
    const indexB = model.ctx.index.get(b)!;
    const shared = this.noisyUtil(model);
    const covered = shared.noisy.areaIdx.includes(indexA) && shared.noisy.areaIdx.includes(indexB);
    const pairUtil = covered ? shared : this.pairUtility(model, indexA, indexB);
    return explainCompare(a, b, model.belief, pairUtil, model.ctx, this.profile);
  }

  beliefSummary() {
    const { belief } = this.built();
    return (this.derived.summary ??= summarizeBelief(belief, DEFAULTS.essFloor));
  }

  setTasteSpace(space: TasteSpace | null): void {
    this.tasteSpace = space;
    // A restored session learns only now whether its last word on looks went against the others.
    if (saysLooks(this.log.at(-1))) this.conflict = this.deriveConflict();
    delete this.derived.homes;
  }

  homes(inventory: HomeInventory): HomeSession {
    const { ctx, belief } = this.built();
    const sessions = (this.derived.homes ??= new WeakMap());
    const kept = sessions.get(inventory);
    if (kept) return kept;
    const session = createHomeSession({
      inventory,
      belief,
      ctx,
      profile: this.profile,
      seed: this.seed,
      space: this.tasteSpace,
      log: this.log,
      conflict: this.conflict,
      questionsAsked: this.questionsAsked(),
    });
    sessions.set(inventory, session);
    return session;
  }

  setMode(mode: SessionMode): void {
    this.mode = mode;
  }

  snapshot(): SessionState {
    return {
      profile: this.rawProfile,
      evidence: this.log.map((logged) => ({ ...logged })),
      seed: this.seed,
      questionsAsked: this.questionsAsked(),
      mode: this.mode,
    };
  }

  restore(state: SessionState, anchorTimes: AnchorTimes): void {
    this.seed = state.seed;
    this.mode = state.mode ?? "areas";
    this.log = state.evidence.map((stored) => ({ ...stored, id: stored.id ?? "" }));
    for (const logged of this.log) if (!logged.id) logged.id = this.newId();
    this.applyProfile(state.profile, anchorTimes);
    this.conflict = this.deriveConflict();
    this.derived = {};
  }

  // Kept in memory for a conversation about homes, the areas' values would only take up room.
  private releaseAreas(model: Built): void {
    delete this.derived.noisy;
    model.util.release?.();
    model.beliefUtil.release?.();
  }

  private explainRelaxation(model: Built, k: number | undefined): RelaxOption[] {
    return explainRelax(
      this.areas,
      this.params,
      this.profile,
      this.anchorTimes,
      model.belief,
      k,
      model.ctx,
    );
  }

  private pairUtility(model: Built, indexA: number, indexB: number): UtilityMatrix {
    return {
      ...model.beliefUtil,
      noisy: noisyUtilities(model.belief, model.ctx, this.profile, this.seed, [indexA, indexB]),
    };
  }

  private conflictFor(
    item: LoggedEvidence,
    others: readonly LoggedEvidence[],
    conflictsWith: string | undefined,
  ): Conflict | null {
    if (conflictsWith === undefined || !worthAsking(item, others, conflictsWith)) return null;
    return { itemId: item.id, conflictsWith };
  }

  private newId(): string {
    let id: string;
    do id = `e${String(this.nextId++).padStart(4, "0")}`;
    while (this.log.some((logged) => logged.id === id));
    return id;
  }

  private questionsAsked(): number {
    return this.log.filter(
      (logged) => logged.answersQuestion ?? LEGACY_ANSWER_TYPES.has(logged.type),
    ).length;
  }

  private applyProfile(profile: Profile, times: AnchorTimes): void {
    const parsed = ProfileSchema.safeParse(profile);
    this.rawProfile = parsed.success ? parsed.data : profile;
    this.anchorTimes = times;
    this.refused = [];
    this.profile = withAnchors(this.rawProfile, (anchor) => {
      if (hasTimes(times, anchor.id, this.areas.length)) return true;
      this.refused.push({
        anchorId: anchor.id,
        reason: "no_times",
        message: `No travel times for anchor ${anchor.label || anchor.id}; it is ignored`,
      });
      return false;
    });
    this.rebuild();
  }

  private built(): Built {
    return this.model ?? this.rebuild();
  }

  private rebuild(): Built {
    const ctx = buildAreaContext(this.areas, this.params, this.profile, this.anchorTimes);
    const prior = samplePrior(ctx.scale, this.seed, {
      n: DEFAULTS.samples,
      layoutSqm: profileLayoutSqm(this.profile, this.params),
      fitted: this.params.fittedPriors,
      savingMean: this.savingMean(),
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

  // "As cheap as possible" is the most one can say.
  private savingMean(): number | undefined {
    return this.profile.home?.asCheapAsPossible ? SAVING_MEAN_CHEAP : savingMeanSaid(this.log);
  }

  private replayLog(built: Built): void {
    if (built.prior.savingMean !== this.savingMean()) {
      this.rebuild();
      return;
    }
    this.model = { ...built, ...this.posterior(built) };
  }

  // The only path that rejuvenates; the conflict checks replay without a move.
  private posterior(model: Model): Posterior {
    const replayed = replay(model.prior, this.log, model.likelihood);
    const moved = rejuvenate(
      replayed,
      model.prior,
      model.util,
      this.log,
      model.ctx,
      this.profile,
      this.seed,
      model.likelihood,
    );
    model.retainLikelihood(this.log);
    this.derived = {};
    return { replayed, belief: moved.belief, beliefUtil: moved.util };
  }

  private noisyUtil(model: Built, k?: number): UtilityMatrix {
    const cached = this.derived.noisy;
    if (cached && (k === undefined || cached.k === k)) return cached.util;
    const size = k ?? DEFAULTS.shortlistSize;
    const util = attachNoisy(
      model.beliefUtil,
      model.belief,
      model.ctx,
      this.profile,
      this.seed,
      size,
    );
    this.derived.noisy = { k: size, util };
    return util;
  }

  private surpriseOf(model: Built, item: LoggedEvidence, others: readonly LoggedEvidence[]) {
    const ofLooks = tasteSurprise(this.tasteSpace, item, others);
    if (item.type === "pick_style" || item.type === "style_word") {
      return ofLooks ?? { p: 1, surprising: false };
    }
    const before =
      others.length === this.log.length
        ? model.replayed
        : replay(model.prior, others, model.likelihood);
    const usual = checkSurprise(item, others, before, model.prior, model.likelihood);
    const isAboutLooks = usual.conflictsWith === undefined && ofLooks?.conflictsWith !== undefined;
    return isAboutLooks ? { ...ofLooks, p: usual.p } : usual;
  }

  private deriveConflict(): Conflict | null {
    const last = this.log[this.log.length - 1];
    if (!last) return null;
    const others = this.log.slice(0, -1);
    const { conflictsWith } = this.surpriseOf(this.built(), last, others);
    return this.conflictFor(last, others, conflictsWith);
  }
}

export function createEngine(areas: AreaFeatures[], params: ModelParams, seed: number): Engine {
  return new EngineSession(areas, params, seed);
}
