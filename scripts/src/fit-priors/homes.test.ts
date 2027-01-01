import {
  FEATURE_KEYS,
  HAND_SET_PRIORS,
  HOME_FEATURE_KEYS,
  PARAM_COUNT,
  createRng,
  samplePrior,
  simulateHomeChoices,
} from "@tokyo/shared";
import type { HomeFitSession, HomeShift, HomeVector, Rng } from "@tokyo/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { fitHomeWeights } from "./em.js";
import { homePosteriorsFor, type HomeSample } from "./sessions.js";

const PARAMS = { rentElasticity: 0.36, layoutAreaSqm: {}, betaShare: 0.04 };
const HOMES_ON_SCREEN = 20;
const SCREENS = 3;
const BUDGETS = [70_000, 90_000, 120_000, 160_000, 220_000];
const TRUTH: HomeShift = {
  taste: 0.6,
  condition: -0.5,
  room_size: -0.4,
  own_facilities: 0.7,
  shared_space: 0.4,
  wishes: 0.5,
};
const OPPOSITE = Object.fromEntries(
  HOME_FEATURE_KEYS.map((key) => [key, -TRUTH[key]]),
) as HomeShift;

const between = (rng: Rng, low: number, high: number): number => low + (high - low) * rng.next();

// A mixed list of flats and share houses. Only share houses have shared space.
function home(rng: Rng, id: number, budget: number): HomeVector {
  const isShare = rng.next() < 0.5;
  const homeSat = {
    taste: rng.next(),
    condition: between(rng, 0.34, 0.66),
    room_size: isShare ? between(rng, 0.1, 0.5) : between(rng, 0.5, 0.9),
    own_facilities: isShare ? [0, 0.5, 0.8][rng.int(3)]! : 1,
    shared_space: isShare ? rng.next() : 0,
    wishes: rng.next(),
  };
  return {
    v: 1,
    house: String(id),
    room: String(id),
    savedYen: between(rng, 0, 0.35) * budget,
    overBudgetYen: 0,
    onceYen: between(rng, 0, 0.1) * budget,
    oddYen: between(rng, -0.1, 0.1) * budget,
    hours: between(rng, 8, 40),
    overCapHours: 0,
    sat: [...FEATURE_KEYS.map(() => rng.next()), ...HOME_FEATURE_KEYS.map((key) => homeSat[key])],
  };
}

function sessions(count: number, homeShift: HomeShift, seed: number): HomeFitSession[] {
  const rng = createRng(seed);
  const perBudget = count / BUDGETS.length;
  return BUDGETS.flatMap((budget, b) => {
    const fitted = { ...HAND_SET_PRIORS, homeShift };
    const people = samplePrior(budget, seed + b, { n: perBudget, fitted });
    return Array.from({ length: perBudget }, (_, i) => {
      const theta = people.theta.slice(i * PARAM_COUNT, (i + 1) * PARAM_COUNT);
      const screens = Array.from({ length: SCREENS }, () =>
        Array.from({ length: HOMES_ON_SCREEN }, (__, id) => home(rng, id, budget)),
      );
      return {
        profile: { anchors: [], enoughMultipliers: {}, budget: { value: budget, firm: false } },
        evidence: [],
        choices: simulateHomeChoices(
          { theta, scale: budget },
          screens,
          PARAMS.betaShare,
          rng.int(2 ** 31),
        ),
      };
    });
  });
}

describe("home weights from everybody's choices", () => {
  let sample: HomeSample;
  let others: HomeSample;
  beforeAll(() => {
    sample = homePosteriorsFor(PARAMS, sessions(500, TRUTH, 7));
    others = homePosteriorsFor(PARAMS, sessions(100, OPPOSITE, 11));
  }, 120_000);

  it(
    "recovers known weights from 500 sessions, and does nothing with fewer",
    { timeout: 60_000 },
    () => {
      const { homeShift, report } = fitHomeWeights(sample.proposals, sample.posteriors, {});
      expect(report.result).toBe("learned");
      for (const key of ["taste", "condition", "room_size", "wishes"] as const) {
        expect(report.weights![key].learned, key).toBe(true);
        expect(Math.abs(homeShift![key] - TRUTH[key]), key).toBeLessThan(0.2);
      }
      // Worth too little beside the rest to be told from 500 sessions, so they are left alone.
      for (const key of ["own_facilities", "shared_space"] as const) {
        expect(report.weights![key].learned, key).toBe(false);
        expect(homeShift![key], key).toBe(0);
      }

      const early = fitHomeWeights(sample.proposals, sample.posteriors.slice(1), {});
      expect(early.homeShift).toBeNull();
      expect(early.report.result).toBe("too_few_sessions");
    },
  );

  it(
    "refuses a set that predicts choices it has not seen worse than the current one",
    { timeout: 60_000 },
    () => {
      // Every fifth session is held out: here those people want the opposite.
      const mixed = sample.posteriors.map((posterior, i) =>
        i % 5 === 0 ? others.posteriors[i / 5]! : posterior,
      );
      const { homeShift, report } = fitHomeWeights(sample.proposals, mixed, {});
      expect(report.result).toBe("predicts_no_better");
      expect(report.heldOut!.gain).toBeLessThan(0);
      expect(homeShift).toBeNull();
    },
  );
});
