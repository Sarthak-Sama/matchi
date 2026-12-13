import {
  FEATURE_KEYS,
  FEATURE_OFFSET,
  LIFESTYLE_AXIS_IDS,
  LIFESTYLE_SUFFICIENCY_TARGETS,
  MAX_SELECTED_LIFESTYLE_AXES,
  QUIETNESS_WEIGHTS,
} from "@tokyo/shared";
import type {
  AreaContext,
  AreaFeatures,
  Confidence,
  FeatureKey,
  LifestyleAxisId,
  OptimizationRequest,
} from "@tokyo/shared";

import { quantile } from "../../lib/stats.js";
import { importApiModule } from "../api-modules.js";
import type { HiddenUser } from "./users.js";

export interface FormCandidate {
  localityId: string;
  nameEn: string;
  nameJa: string;
  wardCode: string;
  wardNameEn: string;
  wardNameJa: string;
  centroid: { lat: number; lon: number };
  rent: { medianYen: number; layout: string; confidence: Confidence; sourcePeriod: string };
  commute: { totalMinutes: number; confidence: Confidence; path: [] };
  lifestyle: Record<string, number | string | null>;
}

type FormRequest = Pick<
  OptimizationRequest,
  "monthlyBudgetYen" | "maxCommuteMinutes" | "preferences"
>;

export interface FormScoring {
  applyHardFilters(
    candidates: readonly FormCandidate[],
    request: FormRequest,
  ): { feasible: readonly FormCandidate[] };
  scoreCandidate(candidate: FormCandidate, request: FormRequest): { localityId: string };
  rankCandidates<T extends { localityId: string }>(scored: readonly T[]): T[];
}

export const loadFormScoring = (): Promise<FormScoring> =>
  importApiModule<FormScoring>("domain/scoring.ts");

type Importance = OptimizationRequest["preferences"][LifestyleAxisId];

const AXIS_FEATURES: Record<LifestyleAxisId, readonly FeatureKey[]> = {
  supermarkets: ["supermarkets"],
  restaurants: ["dining"],
  quietness: ["residential_calm", "road_rail_exposure"],
  konbini: ["konbini"],
  cuisineVariety: ["cuisine_variety"],
  greenSpace: ["green_space"],
  lateNight: ["late_night"],
  health: ["health"],
};

const LEVEL_QUANTILES: readonly [number, Exclude<Importance, undefined>][] = [
  [0.5, "low"],
  [0.75, "medium"],
  [0.9, "high"],
];

type AxisShares = Record<LifestyleAxisId, number>;

function axisShares(user: HiddenUser): AxisShares {
  const magnitude = (key: FeatureKey): number =>
    Math.abs(user.theta[FEATURE_OFFSET + FEATURE_KEYS.indexOf(key)]!);
  const total = FEATURE_KEYS.reduce((s, key) => s + magnitude(key), 0);
  const shares = {} as AxisShares;
  for (const axis of LIFESTYLE_AXIS_IDS)
    shares[axis] = AXIS_FEATURES[axis].reduce((s, key) => s + magnitude(key), 0) / total;
  return shares;
}

export function createFormPreferences(
  users: readonly HiddenUser[],
): (user: HiddenUser) => OptimizationRequest["preferences"] {
  const pooled = users.flatMap((user) => Object.values(axisShares(user)));
  const cuts = LEVEL_QUANTILES.map(([q]) => quantile(pooled, q));
  const level = (share: number): Exclude<Importance, undefined> => {
    const i = cuts.findIndex((cut) => share < cut);
    return i >= 0 ? LEVEL_QUANTILES[i]![1] : "essential";
  };
  return (user) => {
    const shares = axisShares(user);
    const top = [...LIFESTYLE_AXIS_IDS]
      .sort((a, b) => shares[b] - shares[a])
      .slice(0, MAX_SELECTED_LIFESTYLE_AXES);
    return Object.fromEntries(top.map((axis) => [axis, level(shares[axis])]));
  };
}

const cap100 = (x: number): number => Math.min(100, Math.max(0, x));

function lifestyleOf(area: AreaFeatures): FormCandidate["lifestyle"] {
  const targets = LIFESTYLE_SUFFICIENCY_TARGETS;
  const against = (count: number, target: number): number => cap100((100 * count) / target);
  const quiet =
    QUIETNESS_WEIGHTS.residentialZoningShare * (area.residential_zoning_share ?? 0) +
    QUIETNESS_WEIGHTS.inverseRoadRailExposure * (1 - (area.road_rail_exposure_share ?? 0)) +
    QUIETNESS_WEIGHTS.inverseNightlifeDensity *
      (1 - Math.min(1, (area.bar_count ?? 0) / targets.nightlifeForQuietness));
  return {
    normAmenitySupermarket: against(area.supermarket_count, targets.supermarketEquivalent),
    normAmenityRestaurant: against(
      area.restaurant_count + area.cafe_count,
      targets.restaurantsAndCafes,
    ),
    normQuietness: cap100(100 * quiet),
    normAmenityConvenience: against(area.convenience_count, targets.convenience),
    normAmenityCuisineVariety: against(area.cuisine_variety_count, targets.cuisineTypes),
    normGreenSpace: against(area.green_space_share, targets.greenSpaceShare),
    normAmenityLateNight: against(area.late_night_count, targets.lateNight),
    normAmenityHealth: against(area.health_count, targets.health),
    supermarketCount: area.supermarket_count,
    restaurantCount: area.restaurant_count,
    cafeCount: area.cafe_count,
    convenienceCount: area.convenience_count,
    cuisineVarietyCount: area.cuisine_variety_count,
    greenSpaceShare: area.green_space_share,
    lateNightCount: area.late_night_count,
    healthCount: area.health_count,
    sourceDate: null,
    confidence: "medium",
  };
}

export function formCandidates(ctx: AreaContext, layout: string): FormCandidate[] {
  return ctx.areas.flatMap((area, a) => {
    if (!ctx.feasible[a]) return [];
    return [
      {
        localityId: area.locality_id,
        nameEn: area.name_en ?? area.name_ja,
        nameJa: area.name_ja,
        wardCode: area.ward_code,
        wardNameEn: area.ward_name_en ?? "",
        wardNameJa: area.ward_name_ja ?? "",
        centroid: { lat: area.lat, lon: area.lon },
        rent: { medianYen: ctx.rent[a]!, layout, confidence: "medium", sourcePeriod: "" },
        commute: { totalMinutes: ctx.minutes[0]![a]!, confidence: "medium", path: [] },
        lifestyle: lifestyleOf(area),
      },
    ];
  });
}

export function formTopPick(
  scoring: FormScoring,
  candidates: readonly FormCandidate[],
  request: FormRequest,
): string | null {
  const { feasible } = scoring.applyHardFilters(candidates, request);
  const ranked = scoring.rankCandidates(
    feasible.map((candidate) => scoring.scoreCandidate(candidate, request)),
  );
  return ranked[0]?.localityId ?? null;
}
