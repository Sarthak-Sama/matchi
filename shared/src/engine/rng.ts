import type { Rng } from "./types.js";

export const createRng = (seed: number): Rng => {
  let state = seed >>> 0;
  let spare: number | null = null;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const normal = (): number => {
    if (spare !== null) {
      const z = spare;
      spare = null;
      return z;
    }
    const positiveUniform = 1 - next();
    const angleUniform = next();
    const radius = Math.sqrt(-2 * Math.log(positiveUniform));
    spare = radius * Math.sin(2 * Math.PI * angleUniform);
    return radius * Math.cos(2 * Math.PI * angleUniform);
  };

  return {
    next,
    normal,
    lognormal: (mu, sigma) => Math.exp(mu + sigma * normal()),
    int: (n) => Math.floor(next() * n),
  };
};
