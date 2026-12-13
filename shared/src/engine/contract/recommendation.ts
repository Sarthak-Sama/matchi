import type { FeatureKey, ParamKey } from "./parameters.js";

export interface Breakdown {
  rent: number;
  timeCost: number;
  features: Record<FeatureKey, number>;
  budgetPenalty: number;
  capPenalty: number;
  total: number;
}
export type BreakdownTerm = "rent" | "timeCost" | "budgetPenalty" | "capPenalty" | FeatureKey;

export interface AreaConfidence {
  rent: "near_price_point" | "distant_price_point" | "ward_fallback";
  landValueNearestM: number | null;
  access: "high" | "medium" | "low" | null;
  commuteBandMinutes: number;
  lateReturnNotCovered: boolean;
  imputed: FeatureKey[];
}
export type CrimeBand = "low" | "typical" | "high";
export interface AreaSafety {
  quakeRank: number | null;
  floodShare: number | null;
  crimeBand: CrimeBand | null;
}
export interface ShortlistItem {
  localityId: string;
  nameEn: string | null;
  nameJa: string;
  wardNameEn: string | null;
  lat: number;
  lon: number;
  nearestStation: { nameJa: string; nameEn: string | null } | null;
  safety: AreaSafety | null;
  rentYen: number;
  rentRange: [number, number];
  commuteMinutes: number | null;
  commuteRange: [number, number] | null;
  commuteMinutesByAnchor: Record<string, number | null>;
  monthlyTravelHours: number;
  pBest: number;
  regretYen: number;
  role: { param: ParamKey; direction: "higher" | "lower" } | null;
  breakdown: Breakdown;
  vsMedian: Breakdown;
  confidence: AreaConfidence;
  similarNearby?: string[];
}
export type NextQuestion =
  | { kind: "profile_fact"; missing: "anchor" | "trips_per_week" | "layout" | "budget" }
  | { kind: "pick_from_shortlist"; set: string[] }
  | { kind: "pair"; a: string; b: string; pABeatsB: number; evoiYen?: number }
  | { kind: "time_tradeoff"; yen: number; minutes: number; evoiYen: number }
  | { kind: "clarify_conflict"; itemId: string; conflictsWith: string };
export interface ExcludedSummary {
  uninhabited: number;
  nullRent: number;
  nullLifestyle: number;
  missingAccess: number;
  disconnected: number;
  overBudgetFirm: number;
  overCommuteCapFirm: number;
}
export interface RelaxOption {
  limit: "budget" | "commute_cap";
  anchorId?: string;
  step: number;
  newValue: number;
  areasGained: number;
  yenGained: number;
  bestAfterYen: number | null;
  binding: boolean;
}
export interface Recommendation {
  shortlist: ShortlistItem[];
  feasibleCount: number;
  riskYen: number;
  shouldStop: boolean;
  stopReason: "risk_below_threshold" | "question_limit" | "nothing_left_to_learn" | null;
  nextQuestion: NextQuestion | null;
  excluded: ExcludedSummary;
  relax?: RelaxOption[];
  alternative?: { localityId: string; weight: number; param: ParamKey } | null;
  pareto: { cheapest: string | null; closest: string | null; balanced: string | null };
  ess: number;
  informationShare: number;
  priorDriven: boolean;
}

export type WhyNot =
  | { kind: "unknown_area"; localityId: string }
  | { kind: "is_top_pick"; localityId: string }
  | {
      kind: "fails_firm_limit";
      localityId: string;
      limit: "budget" | "commute_cap" | "uninhabited" | "null_rent" | "no_access" | "disconnected";
      by: number;
      unit: "yen" | "minutes" | "none";
      anchorId?: string;
    }
  | { kind: "wins_for_some"; localityId: string; weight: number; param: ParamKey; ratio: number }
  | {
      kind: "needs_weight_change";
      localityId: string;
      term: BreakdownTerm;
      factor: number;
      gapYen: number;
      pWin: number;
    }
  | { kind: "dominated"; localityId: string; gapYen: number; pWin: number };

export interface Comparison {
  a: string;
  b: string;
  diff: Breakdown;
  pABeatsB: number;
}
