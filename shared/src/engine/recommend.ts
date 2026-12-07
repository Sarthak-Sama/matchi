// Greedy shortlist, P_best, regret, risk, stop rule and next question
// (docs/plans/engine-spec.md, "The shortlist", "Ask or stop"). The greedy
// shortlist and question choice read the noise-free util.u; P_best, regret and
// risk read one noisy matrix, util.noisy, over the candidate set C (attachNoisy).
import { areaTerms } from "./area-terms.js";
import { distinguishingParam, informationShare, preMoveEss } from "./belief.js";
import { breakdownAt, medianFeasibleArea, subtractBreakdown, zeroBreakdown } from "./breakdown.js";
import { DEFAULTS } from "./defaults.js";
import {
  commuteRange,
  confidenceOf,
  crimeCuts,
  minutesOrNull,
  paretoPicks,
  rentRange,
  safetyOf,
  similarNearby,
} from "./area-report.js";
import { bestQuestion } from "./questions.js";
import {
  NOISY_CANDIDATES,
  bestAreaPerSample,
  expectedUtility,
  feasibleAreas,
  maskOf,
  noiseFreeUtilities,
  noisyUtilities,
  topFeasible,
} from "./utility.js";
import type {
  AreaContext,
  Belief,
  EngineDefaults,
  NextQuestion,
  Profile,
  ProfileResult,
  RecommendOptions,
  Recommendation,
  ShortlistCache,
  ShortlistItem,
  UtilityMatrix,
} from "./types.js";

/** Profile facts the engine still needs, in asking order. trips_per_week is required by the anchor schema. */
export function missingFacts(
  profile: Profile,
  params?: { layoutAreaSqm: Readonly<Record<string, number>> },
): ProfileResult["missing"] {
  const missing: ProfileResult["missing"] = [];
  if (profile.anchors.length === 0) missing.push("anchor");
  if (profile.anchors.some((a) => !(a.tripsPerWeek > 0))) missing.push("trips_per_week");
  if (!profile.layout || (params && params.layoutAreaSqm[profile.layout] === undefined))
    missing.push("layout");
  if (!profile.budget) missing.push("budget");
  return missing;
}

/** Greedy maximisation of expected utility of the set over feasible areas, min(k, |F|) picks. Returns picks in greedy order. */
export function greedyShortlist(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
): number[] {
  const nA = util.nAreas;
  const cur = new Float64Array(util.nSamples).fill(-Infinity);
  const chosen: number[] = [];
  const candidates: number[] = [];
  for (let a = 0; a < nA; a++) if (feasible[a] && Number.isFinite(util.u[a]!)) candidates.push(a);
  const picks = Math.min(Math.max(0, Math.floor(k)), candidates.length);
  const gain = new Float64Array(candidates.length);
  for (let step = 0; step < picks; step++) {
    // One pass over the samples for all candidates (rows are contiguous); each candidate still sums in sample order.
    gain.fill(0);
    for (let i = 0; i < util.nSamples; i++) {
      const row = i * nA;
      const w = weights[i]!;
      const c = cur[i]!;
      for (let k = 0; k < candidates.length; k++) {
        const x = util.u[row + candidates[k]!]!;
        gain[k] = gain[k]! + w * (x > c ? x : c);
      }
    }
    let best = -1;
    let bestVal = -Infinity;
    for (let k = 0; k < candidates.length; k++) {
      const a = candidates[k]!;
      if (chosen.includes(a)) continue;
      if (gain[k]! > bestVal) {
        bestVal = gain[k]!;
        best = a;
      }
    }
    if (best < 0) break;
    chosen.push(best);
    for (let i = 0; i < util.nSamples; i++) {
      const x = util.u[i * nA + best]!;
      if (x > cur[i]!) cur[i] = x;
    }
  }
  return chosen;
}

/** C = the top NOISY_CANDIDATES feasible areas by expected utility, then any greedy pick not among them. */
function candidateSet(util: UtilityMatrix, shortlist: ShortlistCache): number[] {
  const c = topFeasible(
    util,
    shortlist.weights,
    shortlist.feasible,
    NOISY_CANDIDATES,
    shortlist.eu,
  );
  for (const a of shortlist.picks) if (!c.includes(a)) c.push(a);
  return c;
}

/** util with util.noisy over C for the belief's weights and a shortlist of k; the shortlist is kept so recommend does not recompute it. */
export function attachNoisy(
  util: UtilityMatrix,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  k: number,
): UtilityMatrix {
  const shortlist: ShortlistCache = {
    k,
    weights: belief.weights,
    feasible: ctx.feasible,
    eu: expectedUtility(util, belief.weights),
    picks: greedyShortlist(util, belief.weights, ctx.feasible, k),
  };
  const noisy = noisyUtilities(belief, ctx, profile, seed, candidateSet(util, shortlist));
  return { ...util, noisy, shortlist };
}

/** The cached shortlist of attachNoisy, when it was made for the same weights, feasible set and k. */
function cachedShortlist(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
): ShortlistCache | undefined {
  const s = util.shortlist;
  return s && s.weights === weights && s.feasible === feasible && s.k === k ? s : undefined;
}

/** Noise-free utilities plus the noisy matrix over C for the default shortlist size. */
export function buildUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
): UtilityMatrix {
  return attachNoisy(
    noiseFreeUtilities(belief, ctx, profile),
    belief,
    ctx,
    profile,
    seed,
    DEFAULTS.shortlistSize,
  );
}

/** Per-sample maximum of the noisy u over the feasible areas of C (-Infinity when none). */
function maxOverCandidates(util: UtilityMatrix, feasible: Uint8Array): Float64Array {
  const { areaIdx, u } = util.noisy;
  const nC = areaIdx.length;
  const out = new Float64Array(util.nSamples).fill(-Infinity);
  for (let i = 0; i < util.nSamples; i++) {
    let m = -Infinity;
    for (let c = 0; c < nC; c++)
      if (feasible[areaIdx[c]!] && u[i * nC + c]! > m) m = u[i * nC + c]!;
    out[i] = m;
  }
  return out;
}

/** Column of each area in util.noisy; -1 when the area is not in C. */
function noisyColumns(util: UtilityMatrix, areas: readonly number[]): number[] {
  return areas.map((a) => util.noisy.areaIdx.indexOf(a));
}

/** P_best over the feasible areas of C, noisy; zero elsewhere; sums to 1 when any are feasible. */
export function pBest(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
): Float64Array {
  const out = new Float64Array(util.nAreas);
  const { areaIdx, u } = util.noisy;
  const nC = areaIdx.length;
  for (let i = 0; i < util.nSamples; i++) {
    let best = -1;
    let bestVal = -Infinity;
    for (let c = 0; c < nC; c++) {
      if (!feasible[areaIdx[c]!]) continue;
      const v = u[i * nC + c]!;
      if (best < 0 || v > bestVal) {
        best = c;
        bestVal = v;
      }
    }
    if (best >= 0) out[areaIdx[best]!] = out[areaIdx[best]!]! + weights[i]!;
  }
  return out;
}

/**
 * Risk(S) = sum_i pi_i (max_C u_i - max_S u_i) on the noisy matrix over C.
 * Members of S outside C are ignored. 0 when nothing in C is feasible.
 */
export function riskOfSet(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  set: readonly number[],
): number {
  const maxC = maxOverCandidates(util, feasible);
  const nC = util.noisy.areaIdx.length;
  const cols = noisyColumns(util, set).filter((c) => c >= 0);
  let risk = 0;
  for (let i = 0; i < util.nSamples; i++) {
    if (!Number.isFinite(maxC[i]!)) continue;
    let m = -Infinity;
    for (const c of cols) if (util.noisy.u[i * nC + c]! > m) m = util.noisy.u[i * nC + c]!;
    if (!Number.isFinite(m)) return Infinity; // empty set against a non-empty C
    risk += weights[i]! * Math.max(0, maxC[i]! - m);
  }
  return risk;
}

/** One card per pick, in pick order. */
function shortlistItems(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  picks: readonly number[],
  pb: Float64Array,
  eu: Float64Array,
): ShortlistItem[] {
  const weights = belief.weights;
  const nC = util.noisy.areaIdx.length;
  const maxC = maxOverCandidates(util, ctx.feasible);
  const pickCols = noisyColumns(util, picks);
  const bestInPicks = bestAreaPerSample(util, picks);
  const medianIdx = medianFeasibleArea(belief, ctx, profile);
  const medianBreakdown = medianIdx >= 0 ? breakdownAt(medianIdx, belief, ctx, profile) : null;
  const hours = areaTerms(ctx, profile).hours;
  const cuts = crimeCuts(ctx.areas);
  return picks.map((a, r) => {
    // A pick outside C has no noisy column, so no regret to report.
    const col = pickCols[r]!;
    let regret = 0;
    if (col >= 0) {
      for (let i = 0; i < util.nSamples; i++) {
        if (Number.isFinite(maxC[i]!))
          regret += weights[i]! * Math.max(0, maxC[i]! - util.noisy.u[i * nC + col]!);
      }
    }
    const role = picks.length > 1 ? distinguishingParam(belief, maskOf(bestInPicks, a)) : null;
    const breakdown = breakdownAt(a, belief, ctx, profile);
    const area = ctx.areas[a]!;
    return {
      localityId: area.locality_id,
      nameEn: area.name_en,
      nameJa: area.name_ja,
      wardNameEn: area.ward_name_en,
      lat: area.lat,
      lon: area.lon,
      nearestStation: area.nearest_station_name_ja
        ? { nameJa: area.nearest_station_name_ja, nameEn: area.nearest_station_name_en ?? null }
        : null,
      safety: safetyOf(area, cuts),
      rentYen: ctx.rent[a]!,
      rentRange: rentRange(a, ctx),
      commuteMinutes: minutesOrNull(ctx.minutes[0]?.[a]),
      commuteRange: commuteRange(a, ctx),
      commuteMinutesByAnchor: Object.fromEntries(
        profile.anchors.map((anchor, m) => [anchor.id, minutesOrNull(ctx.minutes[m]?.[a])]),
      ),
      monthlyTravelHours: hours[a]!,
      pBest: pb[a]!,
      regretYen: regret,
      role: role ? { param: role.param, direction: role.direction } : null,
      breakdown,
      vsMedian: medianBreakdown ? subtractBreakdown(breakdown, medianBreakdown) : zeroBreakdown(),
      confidence: confidenceOf(a, ctx, profile),
      similarNearby: similarNearby(a, picks, eu, ctx),
    };
  });
}

interface StopInputs {
  /** A profile fact is missing. */
  missing: boolean;
  conflict: boolean;
  best: { evoiYen: number } | null;
  pickCount: number;
  riskYen: number;
  belief: Belief;
  questionsAsked: number;
  scale: number;
  defaults: EngineDefaults;
}

/**
 * Stop at the question limit, or once the best question is worth less than
 * minEvoiShare of scale while the pre-move ESS is trustworthy, or when no
 * question can be formed. A missing profile fact or an open conflict is always
 * asked about: no stop rule applies. riskYen only labels the stop.
 */
function decideStop(inputs: StopInputs): Pick<Recommendation, "shouldStop" | "stopReason"> {
  const { best, defaults, scale } = inputs;
  if (inputs.missing || inputs.conflict) return { shouldStop: false, stopReason: null };
  const riskLow = inputs.pickCount > 0 && inputs.riskYen < defaults.stopRiskShare * scale;
  if (inputs.questionsAsked >= defaults.maxQuestions) {
    return { shouldStop: true, stopReason: riskLow ? "risk_below_threshold" : "question_limit" };
  }
  const evoiLow =
    (best === null || best.evoiYen < defaults.minEvoiShare * scale) &&
    preMoveEss(inputs.belief) >= defaults.essFloor;
  if (evoiLow) return { shouldStop: true, stopReason: "nothing_left_to_learn" };
  if (best === null)
    return { shouldStop: true, stopReason: riskLow ? "risk_below_threshold" : null };
  return { shouldStop: false, stopReason: null };
}

/** "If I'm wrong about you": the area that wins most often among the samples where the top pick is not the best feasible area. */
function alternativeIfWrong(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  top: number | undefined,
): Recommendation["alternative"] {
  if (top === undefined) return null;
  const bestPerSample = bestAreaPerSample(util, feasibleAreas(ctx.feasible));
  const wins = new Float64Array(util.nAreas);
  for (let i = 0; i < util.nSamples; i++) {
    const b = bestPerSample[i]!;
    if (b >= 0 && b !== top) wins[b] = wins[b]! + belief.weights[i]!;
  }
  let alt = -1;
  for (let a = 0; a < util.nAreas; a++)
    if (wins[a]! > 0 && (alt < 0 || wins[a]! > wins[alt]!)) alt = a;
  if (alt < 0) return null;
  const d = distinguishingParam(belief, maskOf(bestPerSample, alt));
  return d ? { localityId: ctx.areas[alt]!.locality_id, weight: wins[alt]!, param: d.param } : null;
}

export function recommend(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  opts: RecommendOptions,
): Recommendation {
  const k = Math.max(0, Math.floor(opts.k));
  const weights = belief.weights;
  const log = opts.log ?? [];
  let feasibleCount = 0;
  for (let a = 0; a < util.nAreas; a++)
    if (ctx.feasible[a] && Number.isFinite(util.u[a]!)) feasibleCount++;

  const cached = cachedShortlist(util, weights, ctx.feasible, k);
  const picks = cached ? [...cached.picks] : greedyShortlist(util, weights, ctx.feasible, k);
  const eu = cached?.eu ?? expectedUtility(util, weights);
  const pb = pBest(util, weights, ctx.feasible);
  const items = shortlistItems(belief, util, ctx, profile, picks, pb, eu);

  const order = picks.map((a, r) => ({ a, r }));
  order.sort((x, y) => pb[y.a]! - pb[x.a]! || x.r - y.r);
  const ordered = order.map(({ a }) => a);

  const riskYen = picks.length > 0 ? riskOfSet(util, weights, ctx.feasible, picks) : 0;
  const missing = missingFacts(profile);
  const best = ordered.length >= 2 ? bestQuestion(belief, util, ctx, profile, pb, log) : null;
  const { shouldStop, stopReason } = decideStop({
    missing: missing.length > 0,
    conflict: !!opts.conflict,
    best,
    pickCount: picks.length,
    riskYen,
    belief,
    questionsAsked: opts.questionsAsked,
    scale: ctx.scale,
    defaults: opts.defaults,
  });

  return {
    shortlist: order.map(({ r }) => items[r]!),
    feasibleCount,
    riskYen,
    shouldStop,
    stopReason,
    nextQuestion: chooseNextQuestion(opts, missing, shouldStop, best, ordered, ctx),
    excluded: { ...ctx.excluded },
    alternative: alternativeIfWrong(belief, util, ctx, ordered[0]),
    pareto: paretoPicks(
      eu,
      pb,
      picks,
      ctx,
      areaTerms(ctx, profile).hours,
      profile.anchors.length > 0,
    ),
    ess: preMoveEss(belief),
    informationShare: informationShare(belief, opts.priorWidths),
    // One answer narrows one of ~17 parameters, so a width-share threshold would
    // call almost every real session prior-driven; "nothing stated yet" is the honest line.
    priorDriven: !log.some((e) => e.source !== "implicit"),
  };
}

function chooseNextQuestion(
  opts: RecommendOptions,
  missing: ProfileResult["missing"],
  shouldStop: boolean,
  best: ReturnType<typeof bestQuestion>,
  ordered: readonly number[],
  ctx: AreaContext,
): NextQuestion | null {
  if (opts.conflict) return { kind: "clarify_conflict", ...opts.conflict };
  if (missing.length > 0) return { kind: "profile_fact", missing: missing[0]! };
  if (shouldStop || !best) return null;
  if (opts.questionsAsked === 0)
    return { kind: "pick_from_shortlist", set: ordered.map((a) => ctx.areas[a]!.locality_id) };
  return best.question;
}
