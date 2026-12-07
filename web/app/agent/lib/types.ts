export type {
  AgentStateView,
  AgentStreamEvent,
  Anchor,
  AreaConfidence,
  AreaProfile,
  AreaSafety,
  BeliefSummary,
  Breakdown,
  BreakdownTerm,
  Comparison,
  Evidence,
  ExcludedSummary,
  FeatureKey,
  GroundingFailure,
  LoggedEvidence,
  MagnitudeTier,
  NextQuestion,
  ObserveResult,
  ParamKey,
  ParamSummary,
  Profile,
  ProfileResult,
  Recommendation,
  RelaxOption,
  ShortlistItem,
  Strength,
  WhyNot,
} from "@tokyo/shared";

import type { BreakdownTerm, FeatureKey, ParamKey } from "@tokyo/shared";

/** Exhaustive records, so a contract change fails typecheck. */
export const FEATURE_LABELS: Record<FeatureKey, string> = {
  supermarkets: "Supermarkets",
  dining: "Dining",
  konbini: "Convenience stores",
  cuisine_variety: "Cuisine variety",
  late_night: "Late-night options",
  health: "Health care",
  green_space: "Green space",
  residential_calm: "Residential calm",
  road_rail_exposure: "Road and rail noise",
  bars: "Bars",
  dining_reach: "Dining within reach",
  connectedness: "Connectedness",
  safety: "Safety",
  station_walk: "Walk to station",
};

/** Provenance rows also name sources that are not features ("rent", "commute"), which have no label here. */
export function featureLabel(feature: string): string {
  return Object.hasOwn(FEATURE_LABELS, feature) ? FEATURE_LABELS[feature as FeatureKey] : feature;
}

export const FEATURE_KEY_LIST = Object.keys(FEATURE_LABELS) as FeatureKey[];

export const PARAM_LABELS: Record<ParamKey, string> = {
  c_t: "Value of time",
  ...FEATURE_LABELS,
  lambda_b: "Extra cost over budget",
  gamma: "Extra cost past commute cap",
  affluence: "Spending power",
  appetite: "Appetite for amenities",
};

export function termLabel(term: BreakdownTerm): string {
  switch (term) {
    case "rent":
      return "Rent";
    case "timeCost":
      return "Travel time";
    case "budgetPenalty":
      return "Over budget";
    case "capPenalty":
      return "Over commute cap";
    default:
      return FEATURE_LABELS[term];
  }
}
