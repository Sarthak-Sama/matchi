import { areaTerms } from "./area-terms.js";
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
import { askOrStop } from "./ask-or-stop.js";
import { distinguishingParam, informationShare } from "./belief-summary.js";
import { preMoveEss } from "./belief.js";
import { breakdownAt, medianFeasibleArea, subtractBreakdown, zeroBreakdown } from "./breakdown.js";
import { DEFAULTS } from "./defaults.js";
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
  Evidence,
  Profile,
  ProfileResult,
  RecommendOptions,
  Recommendation,
  ShortlistCache,
  ShortlistItem,
  UtilityMatrix,
} from "./types.js";

export function missingFacts(
  profile: Profile,
  params?: { layoutAreaSqm: Readonly<Record<string, number>> },
): ProfileResult["missing"] {
  const missing: ProfileResult["missing"] = [];
  if (profile.anchors.length === 0) missing.push("anchor");
  if (profile.anchors.some((anchor) => !(anchor.tripsPerWeek > 0))) missing.push("trips_per_week");
  const layoutUnknown =
    !profile.layout || (params && params.layoutAreaSqm[profile.layout] === undefined);
  if (layoutUnknown) missing.push("layout");
  if (!profile.budget) missing.push("budget");
  return missing;
}

export function greedyShortlist(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
): number[] {
  const { u, nAreas: areaCount } = util;
  const bestSoFar = new Float64Array(util.nSamples).fill(-Infinity);
  const chosen: number[] = [];
  const candidates: number[] = [];
  for (let a = 0; a < areaCount; a++) {
    if (feasible[a] && Number.isFinite(u[a]!)) candidates.push(a);
  }
  const picks = Math.min(Math.max(0, Math.floor(k)), candidates.length);
  const gain = new Float64Array(candidates.length);
  for (let step = 0; step < picks; step++) {
    gain.fill(0);
    for (let i = 0; i < util.nSamples; i++) {
      const row = i * areaCount;
      const weight = weights[i]!;
      const current = bestSoFar[i]!;
      for (let c = 0; c < candidates.length; c++) {
        const value = u[row + candidates[c]!]!;
        gain[c] = gain[c]! + weight * (value > current ? value : current);
      }
    }
    let best = -1;
    let bestGain = -Infinity;
    for (let c = 0; c < candidates.length; c++) {
      const a = candidates[c]!;
      if (chosen.includes(a)) continue;
      if (gain[c]! > bestGain) {
        bestGain = gain[c]!;
        best = a;
      }
    }
    if (best < 0) break;
    chosen.push(best);
    for (let i = 0; i < util.nSamples; i++) {
      const value = u[i * areaCount + best]!;
      if (value > bestSoFar[i]!) bestSoFar[i] = value;
    }
  }
  return chosen;
}

function candidateSet(util: UtilityMatrix, shortlist: ShortlistCache): number[] {
  const candidates = topFeasible(
    util,
    shortlist.weights,
    shortlist.feasible,
    NOISY_CANDIDATES,
    shortlist.eu,
  );
  for (const a of shortlist.picks) if (!candidates.includes(a)) candidates.push(a);
  return candidates;
}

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

function cachedShortlist(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
): ShortlistCache | undefined {
  const cache = util.shortlist;
  const matches =
    cache && cache.weights === weights && cache.feasible === feasible && cache.k === k;
  return matches ? cache : undefined;
}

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

function maxOverCandidates(util: UtilityMatrix, feasible: Uint8Array): Float64Array {
  const { areaIdx, u } = util.noisy;
  const columnCount = areaIdx.length;
  const maxima = new Float64Array(util.nSamples).fill(-Infinity);
  for (let i = 0; i < util.nSamples; i++) {
    let max = -Infinity;
    for (let c = 0; c < columnCount; c++) {
      if (feasible[areaIdx[c]!] && u[i * columnCount + c]! > max) max = u[i * columnCount + c]!;
    }
    maxima[i] = max;
  }
  return maxima;
}

function noisyColumns(util: UtilityMatrix, areas: readonly number[]): number[] {
  return areas.map((a) => util.noisy.areaIdx.indexOf(a));
}

export function pBest(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
): Float64Array {
  const probabilities = new Float64Array(util.nAreas);
  const { areaIdx, u } = util.noisy;
  const columnCount = areaIdx.length;
  for (let i = 0; i < util.nSamples; i++) {
    let bestColumn = -1;
    let bestValue = -Infinity;
    for (let c = 0; c < columnCount; c++) {
      if (!feasible[areaIdx[c]!]) continue;
      const value = u[i * columnCount + c]!;
      if (bestColumn < 0 || value > bestValue) {
        bestColumn = c;
        bestValue = value;
      }
    }
    if (bestColumn >= 0) {
      const area = areaIdx[bestColumn]!;
      probabilities[area] = probabilities[area]! + weights[i]!;
    }
  }
  return probabilities;
}

export function riskOfSet(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  set: readonly number[],
): number {
  const maxOverAll = maxOverCandidates(util, feasible);
  const columnCount = util.noisy.areaIdx.length;
  const setColumns = noisyColumns(util, set).filter((c) => c >= 0);
  let risk = 0;
  for (let i = 0; i < util.nSamples; i++) {
    if (!Number.isFinite(maxOverAll[i]!)) continue;
    let maxInSet = -Infinity;
    for (const c of setColumns) {
      if (util.noisy.u[i * columnCount + c]! > maxInSet)
        maxInSet = util.noisy.u[i * columnCount + c]!;
    }
    const setHasNoCandidate = !Number.isFinite(maxInSet);
    if (setHasNoCandidate) return Infinity;
    risk += weights[i]! * Math.max(0, maxOverAll[i]! - maxInSet);
  }
  return risk;
}

interface ShortlistScope {
  belief: Belief;
  util: UtilityMatrix;
  ctx: AreaContext;
  profile: Profile;
  picks: readonly number[];
  pBestByArea: Float64Array;
  expectedByArea: Float64Array;
}

function regretOfColumn(scope: ShortlistScope, column: number, maxOverAll: Float64Array): number {
  const { belief, util } = scope;
  const columnCount = util.noisy.areaIdx.length;
  let regret = 0;
  for (let i = 0; i < util.nSamples; i++) {
    if (Number.isFinite(maxOverAll[i]!)) {
      regret +=
        belief.weights[i]! * Math.max(0, maxOverAll[i]! - util.noisy.u[i * columnCount + column]!);
    }
  }
  return regret;
}

function shortlistItems(scope: ShortlistScope): ShortlistItem[] {
  const { belief, util, ctx, profile, picks } = scope;
  const maxOverAll = maxOverCandidates(util, ctx.feasible);
  const pickColumns = noisyColumns(util, picks);
  const bestInPicks = bestAreaPerSample(util, picks);
  const medianArea = medianFeasibleArea(belief, ctx, profile);
  const medianBreakdown = medianArea >= 0 ? breakdownAt(medianArea, belief, ctx, profile) : null;
  const hours = areaTerms(ctx, profile).hours;
  const cuts = crimeCuts(ctx.areas);
  return picks.map((a, position) => {
    const column = pickColumns[position]!;
    const regret = column >= 0 ? regretOfColumn(scope, column, maxOverAll) : 0;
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
      pBest: scope.pBestByArea[a]!,
      regretYen: regret,
      role: role ? { param: role.param, direction: role.direction } : null,
      breakdown,
      vsMedian: medianBreakdown ? subtractBreakdown(breakdown, medianBreakdown) : zeroBreakdown(),
      confidence: confidenceOf(a, ctx, profile),
      similarNearby: similarNearby(a, picks, scope.expectedByArea, ctx),
    };
  });
}

function alternativeIfWrong(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  topPick: number | undefined,
): Recommendation["alternative"] {
  if (topPick === undefined) return null;
  const bestPerSample = bestAreaPerSample(util, feasibleAreas(ctx.feasible));
  const wins = new Float64Array(util.nAreas);
  for (let i = 0; i < util.nSamples; i++) {
    const winner = bestPerSample[i]!;
    if (winner >= 0 && winner !== topPick) wins[winner] = wins[winner]! + belief.weights[i]!;
  }
  let alternative = -1;
  for (let a = 0; a < util.nAreas; a++) {
    if (wins[a]! > 0 && (alternative < 0 || wins[a]! > wins[alternative]!)) alternative = a;
  }
  if (alternative < 0) return null;
  const distinguishing = distinguishingParam(belief, maskOf(bestPerSample, alternative));
  if (!distinguishing) return null;
  return {
    localityId: ctx.areas[alternative]!.locality_id,
    weight: wins[alternative]!,
    param: distinguishing.param,
  };
}

const hasStatedPreference = (log: readonly Evidence[]): boolean =>
  log.some((item) => item.source !== "implicit");

function countFeasible(util: UtilityMatrix, ctx: AreaContext): number {
  const { u } = util;
  let count = 0;
  for (let a = 0; a < util.nAreas; a++) {
    if (ctx.feasible[a] && Number.isFinite(u[a]!)) count++;
  }
  return count;
}

export function recommend(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  options: RecommendOptions,
): Recommendation {
  const k = Math.max(0, Math.floor(options.k));
  const weights = belief.weights;
  const log = options.log ?? [];
  const cached = cachedShortlist(util, weights, ctx.feasible, k);
  const picks = cached ? [...cached.picks] : greedyShortlist(util, weights, ctx.feasible, k);
  const expectedByArea = cached?.eu ?? expectedUtility(util, weights);
  const pBestByArea = pBest(util, weights, ctx.feasible);
  const items = shortlistItems({
    belief,
    util,
    ctx,
    profile,
    picks,
    pBestByArea,
    expectedByArea,
  });

  const ranking = picks.map((area, position) => ({ area, position }));
  ranking.sort((x, y) => pBestByArea[y.area]! - pBestByArea[x.area]! || x.position - y.position);
  const orderedAreas = ranking.map(({ area }) => area);

  const riskYen = picks.length > 0 ? riskOfSet(util, weights, ctx.feasible, picks) : 0;
  const best =
    orderedAreas.length >= 2 ? bestQuestion(belief, util, ctx, profile, pBestByArea, log) : null;
  const { shouldStop, stopReason, nextQuestion } = askOrStop({
    belief,
    ctx,
    options,
    missingFacts: missingFacts(profile),
    best,
    orderedAreas,
    pickCount: picks.length,
    riskYen,
  });

  return {
    shortlist: ranking.map(({ position }) => items[position]!),
    feasibleCount: countFeasible(util, ctx),
    riskYen,
    shouldStop,
    stopReason,
    nextQuestion,
    excluded: { ...ctx.excluded },
    alternative: alternativeIfWrong(belief, util, ctx, orderedAreas[0]),
    pareto: paretoPicks(
      expectedByArea,
      pBestByArea,
      picks,
      ctx,
      areaTerms(ctx, profile).hours,
      profile.anchors.length > 0,
    ),
    ess: preMoveEss(belief),
    informationShare: informationShare(belief, options.priorWidths),
    priorDriven: !hasStatedPreference(log),
  };
}
