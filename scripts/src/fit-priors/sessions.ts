import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  HAND_SET_PRIORS,
  homeProposal,
  homeSessionPosterior,
  proposalStats,
  sessionPosterior,
  tookPick,
  usableFittedPriors,
} from "@tokyo/shared";
import type {
  AreaFeatures,
  FitSession,
  FittedPriors,
  HomeAction,
  HomeChoice,
  HomeFitSession,
  HomeProposal,
  HomeScreen,
  HomeVector,
  ModelParams,
  ProposalStats,
} from "@tokyo/shared";

import { fitPriors } from "./em.js";
import type { FitOptions, FitReport, HomePosterior, SessionPosteriorInBlock } from "./em.js";

const FIT_SEED = 20261205;
export const FIT_SAMPLES = 3000;

// Independent sample sets per session: one shared set would let the fit chase its noise.
const FIT_BLOCKS = 40;

// One choice among twenty homes says a lot, so few samples of a person survive three of them.
const HOME_FIT_SAMPLES = 10_000;
const HOME_FIT_BLOCKS = 10;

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

// What each choice was made from: every home on that screen that had not been answered about yet.
export function homeChoices(
  screens: readonly HomeScreen[],
  actions: readonly HomeAction[],
  finalPick: string | null,
): HomeChoice[] {
  const base = { strength: "normal", source: "tap" } as const;
  const answered = new Set<string>();
  const choices: HomeChoice[] = [];
  const add = (homes: readonly HomeVector[], house: string, action?: HomeAction): void => {
    const judged = homes.find((home) => home.house === house);
    const others = homes.filter((home) => home.house !== house);
    if (!judged || others.length === 0) return;
    if (action?.kind === "reject") {
      const why = action.reason === undefined ? {} : { reason: action.reason };
      choices.push({ ...base, type: "reject_home", home: judged, set: others, ...why });
    } else {
      choices.push({ ...base, type: "choose_home", chosen: judged, over: others });
    }
  };
  for (const action of actions) {
    const homes = screens.find((screen) => screen.n === action.screen)?.homes ?? [];
    const { house, over } = action;
    if (over === undefined) {
      add(
        homes.filter((home) => home.house === house || !answered.has(home.house)),
        house,
        action,
      );
      answered.add(house);
    } else {
      add(
        homes.filter((home) => home.house === house || home.house === over),
        house,
        action,
      );
    }
  }
  const taken = [...screens]
    .reverse()
    .find(({ homes }) => homes.some((home) => tookPick(home.house) === finalPick));
  if (taken) {
    const home = taken.homes.find(({ house }) => tookPick(house) === finalPick)!;
    add(taken.homes, home.house);
  }
  return choices;
}

export interface HomeSample {
  proposals: HomeProposal[];
  posteriors: HomePosterior[];
}

export function homePosteriorsFor(
  params: ModelParams,
  sessions: readonly HomeFitSession[],
  base: FittedPriors = HAND_SET_PRIORS,
  samples = HOME_FIT_SAMPLES,
): HomeSample {
  const proposals = Array.from({ length: HOME_FIT_BLOCKS }, (_, block) =>
    homeProposal(samples, FIT_SEED + block, base),
  );
  const posteriors = sessions.flatMap((session, i) => {
    const block = i % HOME_FIT_BLOCKS;
    const posterior = homeSessionPosterior(params, session, proposals[block]!);
    return posterior === null ? [] : [{ ...posterior, block }];
  });
  return { proposals, posteriors };
}

export function readPriorsFile(path: string): FittedPriors {
  const priors = usableFittedPriors(JSON.parse(readFileSync(resolve(path), "utf8")));
  if (!priors) throw new Error(`${path} is not a usable priors file`);
  return priors;
}
