import type {
  Confidence,
  FactorEvidence,
  LifestyleAxisId,
  NeighborhoodResult,
  OptimizationRequest,
} from "@tokyo/shared";
import {
  AFFORDABILITY_FULL_SCORE_RATIO,
  CATCHMENT_LABEL,
  COMMUTE_FULL_SCORE_MINUTES,
  COMMUTE_LABEL,
  IMPORTANCE_VALUES,
  LIFESTYLE_AXES,
  LIFESTYLE_AXIS_IDS,
  OVERALL_WEIGHTS,
  REASON_NEGATIVE_THRESHOLD,
  REASON_POSITIVE_THRESHOLD,
  RENT_LABEL,
} from "@tokyo/shared";
import type { RentEstimateResult } from "@tokyo/shared";

import { LIFESTYLE_AXIS_DESCRIBERS } from "./lifestyle-axis-describe.js";
import { percentile } from "./percentile.js";
import type { CommuteEstimateResult } from "./transit/commute.js";

export interface LifestyleMetricsInput {
  readonly normAmenitySupermarket: number;
  readonly normAmenityRestaurant: number;
  readonly normQuietness: number;
  readonly normAmenityConvenience: number;
  readonly normAmenityCuisineVariety: number;
  readonly normGreenSpace: number;
  readonly normAmenityLateNight: number;
  readonly normAmenityHealth: number;
  readonly supermarketCount: number;
  readonly restaurantCount: number;
  readonly cafeCount: number;
  readonly convenienceCount: number;
  readonly cuisineVarietyCount: number;
  readonly greenSpaceShare: number;
  readonly lateNightCount: number;
  readonly healthCount: number;
  readonly sourceDate: string | null;
  readonly confidence: Confidence;
}

export interface Candidate {
  readonly localityId: string;
  readonly nameEn: string;
  readonly nameJa: string;
  readonly wardCode: string;
  readonly wardNameEn: string;
  readonly wardNameJa: string;
  readonly centroid: { readonly lat: number; readonly lon: number };
  readonly polygon?: unknown | null;
  readonly nearbyStations?: readonly {
    readonly stationGroupId: string;
    readonly nameEn: string;
    readonly nameJa: string;
    readonly walkMinutes: number;
  }[];
  readonly rent: RentEstimateResult;
  readonly commute: CommuteEstimateResult | null;
  readonly lifestyle: LifestyleMetricsInput;
}

export interface HardFilterDiagnostics {
  readonly candidatesConsidered: number;
  readonly excludedByRent: number;
  readonly excludedByCommute: number;
  readonly excludedByDisconnected: number;
  readonly feasibleCount: number;
  readonly suggestion: string | null;
}

export interface HardFilterResult {
  readonly feasible: readonly Candidate[];
  readonly diagnostics: HardFilterDiagnostics;
}

export function applyHardFilters(
  candidates: readonly Candidate[],
  request: OptimizationRequest,
): HardFilterResult {
  const feasible: Candidate[] = [];
  const excluded: ExcludedCandidates = { disconnected: 0, commuteMinutes: [], rentMedians: [] };

  for (const candidate of candidates) {
    const { commute, rent } = candidate;
    if (!commute) {
      excluded.disconnected += 1;
    } else if (commute.totalMinutes > request.maxCommuteMinutes) {
      excluded.commuteMinutes.push(commute.totalMinutes);
    } else if (rent.medianYen > request.monthlyBudgetYen) {
      excluded.rentMedians.push(rent.medianYen);
    } else {
      feasible.push(candidate);
    }
  }

  const suggestion = feasible.length === 0 ? buildSuggestion(candidates.length, excluded) : null;

  return {
    feasible,
    diagnostics: {
      candidatesConsidered: candidates.length,
      excludedByRent: excluded.rentMedians.length,
      excludedByCommute: excluded.commuteMinutes.length,
      excludedByDisconnected: excluded.disconnected,
      feasibleCount: feasible.length,
      suggestion,
    },
  };
}

interface ExcludedCandidates {
  disconnected: number;
  readonly commuteMinutes: number[];
  readonly rentMedians: number[];
}

function lowerQuartile(values: readonly number[]): number {
  return percentile(
    [...values].sort((a, b) => a - b),
    0.25,
  );
}

function buildSuggestion(
  candidatesConsidered: number,
  excluded: ExcludedCandidates,
): string | null {
  if (candidatesConsidered === 0) return null;

  const reasons = [
    { key: "disconnected" as const, count: excluded.disconnected },
    { key: "commute" as const, count: excluded.commuteMinutes.length },
    { key: "rent" as const, count: excluded.rentMedians.length },
  ];
  const dominant = reasons.reduce((best, reason) => (reason.count > best.count ? reason : best));

  if (dominant.count === 0) return null;

  const prefix = "No areas fit.";

  if (dominant.key === "disconnected") {
    return (
      `${prefix} No commute route was found for ${dominant.count} of ${candidatesConsidered} ` +
      `areas — try a different destination station or arrival time.`
    );
  }

  if (dominant.key === "commute") {
    const suggestedMinutes = Math.round(lowerQuartile(excluded.commuteMinutes));
    return (
      `${prefix} Commute excluded ${dominant.count} of ${candidatesConsidered} areas — try ` +
      `raising the max commute to about ${suggestedMinutes} minutes.`
    );
  }

  const suggestedBudget = Math.round(lowerQuartile(excluded.rentMedians) / 1000) * 1000;
  return (
    `${prefix} Rent excluded ${dominant.count} of ${candidatesConsidered} areas — try raising ` +
    `the budget to about ¥${suggestedBudget.toLocaleString("en-US")}.`
  );
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function scoreAffordability(rentMedianYen: number, budgetYen: number): number {
  const fullScoreThreshold = budgetYen * AFFORDABILITY_FULL_SCORE_RATIO;

  if (rentMedianYen <= fullScoreThreshold) return 100;
  if (rentMedianYen >= budgetYen) return 0;

  return (100 * (budgetYen - rentMedianYen)) / (budgetYen - fullScoreThreshold);
}

export function scoreCommute(totalMinutes: number, maxCommuteMinutes: number): number {
  if (totalMinutes <= COMMUTE_FULL_SCORE_MINUTES) return 100;
  if (totalMinutes >= maxCommuteMinutes) return 0;

  return (
    (100 * (maxCommuteMinutes - totalMinutes)) / (maxCommuteMinutes - COMMUTE_FULL_SCORE_MINUTES)
  );
}

export interface LifestyleScoreResult {
  readonly score: number;
  readonly factors: readonly FactorEvidence[];
}

export function scoreLifestyle(
  metrics: LifestyleMetricsInput,
  preferences: OptimizationRequest["preferences"],
): LifestyleScoreResult {
  const selected = LIFESTYLE_AXIS_IDS.flatMap((id) => {
    const importance = preferences[id];
    return importance === undefined ? [] : [{ id, importance }];
  });

  if (selected.length === 0) {
    return { score: 0, factors: [] };
  }

  const importanceTotal = selected.reduce(
    (sum, axis) => sum + IMPORTANCE_VALUES[axis.importance],
    0,
  );

  const axes = selected.map(({ id, importance }) => {
    const share = IMPORTANCE_VALUES[importance] / importanceTotal;
    return { share, factor: lifestyleFactor(id, share, metrics) };
  });
  const score = axes.reduce((sum, axis) => sum + axis.factor.componentScore * axis.share, 0);

  return { score, factors: axes.map((axis) => axis.factor) };
}

function lifestyleFactor(
  id: LifestyleAxisId,
  share: number,
  metrics: LifestyleMetricsInput,
): FactorEvidence {
  const effectiveWeight = OVERALL_WEIGHTS.lifestyle * share;
  const { componentScore, rawValue, rawValueLabel } =
    LIFESTYLE_AXIS_DESCRIBERS[id].describe(metrics);

  return {
    key: id,
    label: LIFESTYLE_AXES[id].label,
    rawValue,
    rawValueLabel,
    componentScore,
    effectiveWeight,
    pointContribution: roundToOneDecimal(componentScore * effectiveWeight),
    sourceDate: metrics.sourceDate,
    confidence: metrics.confidence,
    explanation: `${rawValueLabel}, weighted at ${(effectiveWeight * 100).toFixed(1)}% of your overall score.`,
    direction: classifyDirection(componentScore),
  };
}

function classifyDirection(componentScore: number): FactorEvidence["direction"] {
  if (componentScore > REASON_POSITIVE_THRESHOLD * 100) return "positive";
  if (componentScore < REASON_NEGATIVE_THRESHOLD * 100) return "negative";
  return "neutral";
}

function normalizeCommute(commute: CommuteEstimateResult) {
  return {
    ...commute,
    mode: commute.mode ?? "transit",
    rangeMinutes: commute.rangeMinutes ?? { min: commute.totalMinutes, max: commute.totalMinutes },
    path: commute.path.map((hop) => ({ ...hop })),
  };
}

export type ScoredCandidate = Omit<NeighborhoodResult, "rank">;

function affordabilityFactor(rent: RentEstimateResult, monthlyBudgetYen: number): FactorEvidence {
  const score = scoreAffordability(rent.medianYen, monthlyBudgetYen);
  return {
    key: "affordability",
    label: "Affordability",
    rawValue: rent.medianYen,
    rawValueLabel: `¥${rent.medianYen.toLocaleString("en-US")} ${RENT_LABEL}`,
    componentScore: score,
    effectiveWeight: OVERALL_WEIGHTS.affordability,
    pointContribution: roundToOneDecimal(score * OVERALL_WEIGHTS.affordability),
    sourceDate: rent.sourcePeriod,
    confidence: rent.confidence,
    explanation: `¥${rent.medianYen.toLocaleString("en-US")} ${RENT_LABEL} against a ¥${monthlyBudgetYen.toLocaleString("en-US")} budget scores ${Math.round(score)}/100 on affordability.`,
    direction: classifyDirection(score),
  };
}

function commuteFactor(commute: CommuteEstimateResult, maxCommuteMinutes: number): FactorEvidence {
  const score = scoreCommute(commute.totalMinutes, maxCommuteMinutes);
  return {
    key: "commute",
    label: "Commute",
    rawValue: commute.totalMinutes,
    rawValueLabel: `${Math.round(commute.totalMinutes)} min ${COMMUTE_LABEL}`,
    componentScore: score,
    effectiveWeight: OVERALL_WEIGHTS.commute,
    pointContribution: roundToOneDecimal(score * OVERALL_WEIGHTS.commute),
    sourceDate: null,
    confidence: commute.confidence,
    explanation: `A ${Math.round(commute.totalMinutes)} min commute (${COMMUTE_LABEL}) against a ${maxCommuteMinutes} min cap scores ${Math.round(score)}/100 on commute.`,
    direction: classifyDirection(score),
  };
}

export function scoreCandidate(
  candidate: Candidate,
  request: OptimizationRequest,
): ScoredCandidate {
  const commute = candidate.commute;
  if (!commute) {
    throw new Error(
      `scoreCandidate: candidate "${candidate.localityId}" has no commute result — it ` +
        `should have been excluded by applyHardFilters (the "disconnected" rule) before scoring.`,
    );
  }

  const factors: FactorEvidence[] = [
    affordabilityFactor(candidate.rent, request.monthlyBudgetYen),
    commuteFactor(commute, request.maxCommuteMinutes),
    ...scoreLifestyle(candidate.lifestyle, request.preferences).factors,
  ];

  const roundedContributionSum = factors.reduce((sum, factor) => sum + factor.pointContribution, 0);
  const overallScore = Math.min(100, roundToOneDecimal(roundedContributionSum));

  const { reasonsFor, reasonsAgainst } = buildReasons(factors);

  return {
    localityId: candidate.localityId,
    nameEn: candidate.nameEn,
    nameJa: candidate.nameJa,
    wardCode: candidate.wardCode,
    wardNameEn: candidate.wardNameEn,
    wardNameJa: candidate.wardNameJa,
    centroid: candidate.centroid,
    polygon: candidate.polygon ?? null,
    nearbyStations: (candidate.nearbyStations ?? []).map((station) => ({ ...station })),
    overallScore,
    rent: candidate.rent,
    commute: normalizeCommute(commute),
    factors,
    reasonsFor,
    reasonsAgainst,
    catchmentLabel: CATCHMENT_LABEL,
  };
}

export function buildReasons(factors: readonly FactorEvidence[]): {
  reasonsFor: string[];
  reasonsAgainst: string[];
} {
  const positive = factors.filter((f) => f.direction === "positive");
  const negative = factors.filter((f) => f.direction === "negative");

  const gapFor = (f: FactorEvidence) => f.componentScore / 100 - REASON_POSITIVE_THRESHOLD;
  const gapAgainst = (f: FactorEvidence) => REASON_NEGATIVE_THRESHOLD - f.componentScore / 100;

  const byWeightThenGap =
    (gap: (f: FactorEvidence) => number) =>
    (a: FactorEvidence, b: FactorEvidence): number => {
      if (b.effectiveWeight !== a.effectiveWeight) return b.effectiveWeight - a.effectiveWeight;
      return gap(b) - gap(a);
    };

  const sortedFor = [...positive].sort(byWeightThenGap(gapFor));
  const sortedAgainst = [...negative].sort(byWeightThenGap(gapAgainst));

  return {
    reasonsFor: sortedFor.slice(0, 3).map((f) => `${f.label} is a strength: ${f.rawValueLabel}.`),
    reasonsAgainst: sortedAgainst
      .slice(0, 3)
      .map((f) => `${f.label} is a weakness: ${f.rawValueLabel}.`),
  };
}

export function rankCandidates(scored: readonly ScoredCandidate[]): NeighborhoodResult[] {
  const sorted = [...scored].sort((a, b) => {
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    if (a.commute.totalMinutes !== b.commute.totalMinutes) {
      return a.commute.totalMinutes - b.commute.totalMinutes;
    }
    if (a.rent.medianYen !== b.rent.medianYen) return a.rent.medianYen - b.rent.medianYen;
    return a.localityId.localeCompare(b.localityId);
  });

  return sorted.map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}
