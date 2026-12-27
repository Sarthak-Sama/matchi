import type { FittedPriors } from "../priors.js";
import type { AreaFeatures } from "./area-features.js";
import type { Belief, BeliefSummary } from "./belief.js";
import type { HomeInventory, HomeSession, TasteSpace } from "./home.js";
import type { Evidence, ObserveResult } from "./evidence.js";
import type { EngineDefaults, ModelParams } from "./model-params.js";
import type { AnchorTimes, Profile, ProfileResult } from "./profile.js";
import type {
  Comparison,
  ExcludedSummary,
  Recommendation,
  RelaxOption,
  WhyNot,
} from "./recommendation.js";
import type { SessionMode, SessionState } from "./session.js";

export interface Rng {
  next(): number;
  normal(): number;
  lognormal(mu: number, sigma: number): number;
  int(n: number): number;
}

export interface AreaContext {
  areas: readonly AreaFeatures[];
  index: ReadonlyMap<string, number>;
  rent: Float64Array;
  minutes: Float64Array[];
  // Row-major: sat[a * FEATURE_KEYS.length + j]; imputed is laid out the same way.
  sat: Float64Array;
  sigmaRent: Float64Array;
  commuteSigma: Float64Array;
  betaShare?: number;
  tauShare?: number;
  rentWardCorrelation?: number;
  travelAnchorCorrelation?: number;
  feasible: Uint8Array;
  imputed: Uint8Array;
  excluded: ExcludedSummary;
  scale: number;
}

export interface ShortlistCache {
  k: number;
  weights: Float64Array;
  feasible: Uint8Array;
  eu: Float64Array;
  picks: number[];
}

export interface UtilityMatrix {
  // u[i * nAreas + a], noise-free; noisy.u[i * areaIdx.length + c] holds the candidate columns.
  u: Float32Array;
  nSamples: number;
  nAreas: number;
  noisy: {
    areaIdx: Int32Array;
    u: Float32Array;
  };
  shortlist?: ShortlistCache;
  // Gives back the memory of u until it is read again.
  release?(): void;
}

export interface SamplePriorOptions {
  n?: number;
  layoutSqm?: number;
  fitted?: FittedPriors;
  savingMean?: number;
}

export type BoundLikelihood = (e: Evidence, belief: Belief, out: Float64Array) => void;

export interface RecommendOptions {
  k: number;
  questionsAsked: number;
  defaults: EngineDefaults;
  log?: readonly Evidence[];
  priorWidths?: Float64Array;
  conflict?: { itemId: string; conflictsWith: string } | null;
}

export interface Engine {
  setProfile(p: Profile, anchorTimes: AnchorTimes): ProfileResult;
  observe(e: Evidence): ObserveResult;
  removeEvidence(id: string): void;
  recommend(k?: number): Recommendation;
  whyNot(localityId: string): WhyNot;
  relax(): RelaxOption[];
  compare(a: string, b: string): Comparison;
  beliefSummary(): BeliefSummary;
  setTasteSpace(space: TasteSpace | null): void;
  homes(inventory: HomeInventory): HomeSession;
  setMode(mode: SessionMode): void;
  snapshot(): SessionState;
  restore(s: SessionState, anchorTimes: AnchorTimes): void;
}
export type CreateEngine = (areas: AreaFeatures[], params: ModelParams, seed: number) => Engine;
