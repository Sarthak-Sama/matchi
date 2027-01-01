import { z } from "zod";

import type { NumericColumn } from "./area-features.js";

export const FEATURE_KEYS = [
  "supermarkets",
  "dining",
  "konbini",
  "cuisine_variety",
  "late_night",
  "health",
  "green_space",
  "residential_calm",
  "road_rail_exposure",
  "bars",
  "dining_reach",
  "connectedness",
  // Appended last so the packed index of every earlier parameter is unchanged.
  "safety",
  "station_walk",
] as const;
export const FeatureKeySchema = z.enum(FEATURE_KEYS);
export type FeatureKey = z.infer<typeof FeatureKeySchema>;

export const HOME_FEATURE_KEYS = [
  "taste",
  "condition",
  "room_size",
  "own_facilities",
  "shared_space",
  "wishes",
] as const;
export type HomeFeatureKey = (typeof HOME_FEATURE_KEYS)[number];

// What a person can say matters to them: an area feature, a home feature, or saving money.
export const WeightKeySchema = z.enum([...FEATURE_KEYS, ...HOME_FEATURE_KEYS, "saving"]);
export type WeightKey = z.infer<typeof WeightKeySchema>;

export const PARAM_KEYS = [
  "c_t",
  ...FEATURE_KEYS,
  "lambda_b",
  "gamma",
  "affluence",
  "appetite",
  // Appended last so the packed index of every earlier parameter is unchanged.
  ...HOME_FEATURE_KEYS,
  "saving",
  "discount",
] as const;
export const ParamKeySchema = z.enum(PARAM_KEYS);
export type ParamKey = z.infer<typeof ParamKeySchema>;
export const PARAM_COUNT = PARAM_KEYS.length;

export const C_T_INDEX = PARAM_KEYS.indexOf("c_t");
export const FEATURE_OFFSET = PARAM_KEYS.indexOf(FEATURE_KEYS[0]);
export const LAMBDA_B_INDEX = PARAM_KEYS.indexOf("lambda_b");
export const GAMMA_INDEX = PARAM_KEYS.indexOf("gamma");
export const AFFLUENCE_INDEX = PARAM_KEYS.indexOf("affluence");
export const APPETITE_INDEX = PARAM_KEYS.indexOf("appetite");
export const HOME_OFFSET = PARAM_KEYS.indexOf(HOME_FEATURE_KEYS[0]);
export const SAVING_INDEX = PARAM_KEYS.indexOf("saving");
export const DISCOUNT_INDEX = PARAM_KEYS.indexOf("discount");
export const BARS_INDEX = FEATURE_OFFSET + FEATURE_KEYS.indexOf("bars");

export const ARCHETYPES = [
  "student",
  "young_professional",
  "couple",
  "family",
  "remote_worker",
] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export type FeatureSign = "positive" | "negative" | "either";
export interface FeatureDef {
  key: FeatureKey;
  label: string;
  columns: readonly NumericColumn[];
  h: number | null;
  sign: FeatureSign;
  derived?: (x: number, valueOf: (key: FeatureKey) => number) => number;
}
