import { HAND_SET_PRIORS, proposalStats } from "@tokyo/shared";
import { createRng } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { fitPriors, type SessionPosteriorInBlock } from "./em.js";

const N = 2000;
const stats = proposalStats(N, 11);
const blocks = [stats];

/** A session that reveals its person's archetype up to a little noise: posterior weight on samples of that archetype. */
function session(
  archetype: number,
  layoutClass: SessionPosteriorInBlock["layoutClass"],
): SessionPosteriorInBlock {
  const weights = new Float32Array(N);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    weights[i] = stats.archetype[i] === archetype ? 1 : 0.05;
    sum += weights[i]!;
  }
  for (let i = 0; i < N; i++) weights[i] = weights[i]! / sum;
  return { weights, ess: 1000, layoutClass, block: 0 };
}

function population(mix: readonly number[], n: number, seed: number): SessionPosteriorInBlock[] {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => {
    let u = rng.next();
    let k = 0;
    while (k < mix.length - 1 && (u -= mix[k]!) > 0) k++;
    return session(k, "mid");
  });
}

describe("fitPriors", () => {
  const truth = [0.05, 0.1, 0.1, 0.65, 0.1]; // hand-set mid is [0.1, 0.3, 0.3, 0.1, 0.2]
  const l1 = (a: readonly number[], b: readonly number[]): number =>
    a.reduce((s, x, i) => s + Math.abs(x - b[i]!), 0);

  it("below the sample gate it returns the hand-set priors, unfitted", () => {
    const { priors } = fitPriors(blocks, population(truth, 450, 1), { minSessions: 500 });
    expect(priors.fitted).toBe(false);
    expect(priors.mix).toEqual(HAND_SET_PRIORS.mix);
    expect(priors.scaleShift).toEqual(HAND_SET_PRIORS.scaleShift);
  });

  it("recovers a mix that differs from the hand-set one, shrunk toward it", () => {
    const { priors } = fitPriors(blocks, population(truth, 600, 2));
    expect(priors.fitted).toBe(true);
    expect(l1(priors.mix.mid, truth)).toBeLessThan(0.5 * l1(HAND_SET_PRIORS.mix.mid, truth));
    // The classes with no sessions keep the hand-set mix.
    expect(l1(priors.mix.large, HAND_SET_PRIORS.mix.large)).toBeLessThan(1e-9);
    // A stronger prior pulls the same data back toward the hand-set mix.
    const strong = fitPriors(blocks, population(truth, 600, 2), { mixPseudoCount: 4000 }).priors;
    expect(l1(strong.mix.mid, HAND_SET_PRIORS.mix.mid)).toBeLessThan(
      l1(priors.mix.mid, HAND_SET_PRIORS.mix.mid),
    );
  });
});
