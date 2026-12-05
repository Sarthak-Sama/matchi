import { buildAreaContext, createEngine, noisyUtilities, SYNTHETIC_PARAMS, syntheticAreas, syntheticProfile, syntheticTimes } from '@tokyo/shared';
import type { AnchorTimes, AreaFeatures, Confidence, ModelParams, OptimizationRequest, Profile } from '@tokyo/shared';

import { repoPath } from './repo.js';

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

type FormRequest = Pick<OptimizationRequest, 'monthlyBudgetYen' | 'maxCommuteMinutes' | 'preferences'>;

export interface ScoringModules {
  applyHardFilters(candidates: readonly FormCandidate[], request: FormRequest): { feasible: readonly FormCandidate[] };
  scoreCandidate(candidate: FormCandidate, request: FormRequest): { localityId: string };
  rankCandidates<T extends { localityId: string }>(scored: readonly T[]): T[];
}

export interface EngineModules {
  createEngine: typeof createEngine;
  buildAreaContext: typeof buildAreaContext;
  noisyUtilities: typeof noisyUtilities;
  scoring: ScoringModules;
}

export interface SyntheticModules {
  SYNTHETIC_PARAMS: ModelParams;
  syntheticAreas: (n?: number, seed?: number) => AreaFeatures[];
  syntheticTimes: (areas: readonly AreaFeatures[], anchorId?: string, seed?: number) => AnchorTimes;
  syntheticProfile: (overrides?: Partial<Profile>) => Profile;
}

export async function loadEngine(): Promise<EngineModules> {
  // The API's form scoring is loaded by path: a static relative import would sit outside this package's rootDir.
  const scoring = (await import(/* @vite-ignore */ repoPath('api/src/domain/scoring.ts'))) as ScoringModules;
  return { createEngine, buildAreaContext, noisyUtilities, scoring };
}

export function loadSynthetic(): Promise<SyntheticModules> {
  return Promise.resolve({ SYNTHETIC_PARAMS, syntheticAreas, syntheticTimes, syntheticProfile });
}
