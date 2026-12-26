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
  RejectReason,
  RelaxOption,
  ShortlistItem,
  Strength,
  WhyNot,
} from "@tokyo/shared";

import type { BreakdownTerm, FeatureKey, HomeFeatureKey, ParamKey, WeightKey } from "@tokyo/shared";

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

const HOME_FEATURE_LABELS: Record<HomeFeatureKey, string> = {
  taste: "Looks",
  condition: "Condition",
  room_size: "Room size",
  own_facilities: "Own bathroom and kitchen",
  shared_space: "Shared space",
  wishes: "Your wishes",
};

export const WEIGHT_LABELS: Record<WeightKey, string> = {
  ...FEATURE_LABELS,
  ...HOME_FEATURE_LABELS,
  saving: "Saving money",
};

export function featureLabel(feature: string): string {
  return Object.hasOwn(WEIGHT_LABELS, feature) ? WEIGHT_LABELS[feature as WeightKey] : feature;
}

export const FEATURE_KEY_LIST = Object.keys(FEATURE_LABELS) as FeatureKey[];

export const PARAM_LABELS: Record<ParamKey, string> = {
  c_t: "Value of time",
  ...FEATURE_LABELS,
  lambda_b: "Extra cost over budget",
  gamma: "Extra cost past commute cap",
  affluence: "Spending power",
  appetite: "Appetite for amenities",
  ...HOME_FEATURE_LABELS,
  saving: "Value of money saved",
  discount: "Trust in a low price",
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
