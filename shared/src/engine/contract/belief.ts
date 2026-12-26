import type { FittedPriors } from "../priors.js";
import type { ParamKey } from "./parameters.js";

export interface Belief {
  n: number;
  // Row-major: theta[i * PARAM_COUNT + p].
  theta: Float64Array;
  archetype: Uint8Array;
  weights: Float64Array;
  scale: number;
  rejuvenated?: boolean;
  essBeforeMove?: number;
  priors?: FittedPriors;
  savingMean?: number;
}
export interface ParamSummary {
  param: ParamKey;
  median: number;
  p10: number;
  p90: number;
  shareOfBudget: { median: number; p10: number; p90: number } | null;
}
export interface BeliefSummary {
  params: ParamSummary[];
  ess: number;
  lowConfidence: boolean;
  scale: number;
}
