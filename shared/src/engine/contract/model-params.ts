import type { FittedPriors } from "../priors.js";

export interface ModelParams {
  rentElasticity: number;
  layoutAreaSqm: Readonly<Record<string, number>>;
  rentClamp?: readonly [number, number];
  commuteError?: Readonly<Partial<Record<"high" | "medium" | "low", CommuteErrorBand>>>;
  rentSpreadByWard?: Readonly<Record<string, number>>;
  betaShare?: number;
  tauShare?: number;
  rentWardCorrelation?: number;
  travelAnchorCorrelation?: number;
  fittedPriors?: FittedPriors;
}

export interface CommuteErrorBand {
  n: number;
  meanErrorMinutes: number;
  maeMinutes: number;
  p90AbsErrorMinutes: number;
}

export interface EngineDefaults {
  samples: number;
  shortlistSize: number;
  stopRiskShare: number;
  maxQuestions: number;
  minEvoiShare: number;
  essFloor: number;
}
