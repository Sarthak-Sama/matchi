import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { proposalStats, sessionPosterior, usableFittedPriors } from "@tokyo/shared";
import type {
  AreaFeatures,
  FitSession,
  FittedPriors,
  ModelParams,
  ProposalStats,
} from "@tokyo/shared";

import { fitPriors } from "./em.js";
import type { FitOptions, FitReport, SessionPosteriorInBlock } from "./em.js";

const FIT_SEED = 20261205;
export const FIT_SAMPLES = 3000;

// Independent sample sets per session: one shared set would let the fit chase its noise.
const FIT_BLOCKS = 40;

export const fitBlocks = (samples = FIT_SAMPLES): ProposalStats[] =>
  Array.from({ length: FIT_BLOCKS }, (_, block) => proposalStats(samples, FIT_SEED + block));

export function posteriorsFor(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  sessions: readonly FitSession[],
  samples = FIT_SAMPLES,
): (SessionPosteriorInBlock | null)[] {
  return sessions.map((session, i) => {
    const block = i % FIT_BLOCKS;
    const posterior = sessionPosterior(areas, params, session, samples, FIT_SEED + block);
    return posterior === null ? null : { ...posterior, block };
  });
}

export function fitFromSessions(
  areas: readonly AreaFeatures[],
  params: ModelParams,
  sessions: readonly FitSession[],
  options: Partial<FitOptions> = {},
  samples = FIT_SAMPLES,
): { priors: FittedPriors; report: FitReport & { unreplayable: number } } {
  const replayed = posteriorsFor(areas, params, sessions, samples);
  const posteriors = replayed.filter((p): p is SessionPosteriorInBlock => p !== null);
  const unreplayable = replayed.length - posteriors.length;
  const { priors, report } = fitPriors(fitBlocks(samples), posteriors, options);
  return {
    priors: { ...priors, info: { ...priors.info, unreplayable } },
    report: { ...report, unreplayable },
  };
}

export function readPriorsFile(path: string): FittedPriors {
  const priors = usableFittedPriors(JSON.parse(readFileSync(resolve(path), "utf8")));
  if (!priors) throw new Error(`${path} is not a usable priors file`);
  return priors;
}
