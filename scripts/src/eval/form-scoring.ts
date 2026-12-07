import type { Confidence, OptimizationRequest } from "@tokyo/shared";

import { importApiModule } from "./api-modules.js";

/** The part of the API's scoring Candidate that the form scoring reads. */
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

/** api/src/domain/scoring.ts, typed for what the simulation calls. */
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
