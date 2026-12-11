// The utility of an area for a sampled person, noise-free and noisy.
// U = -rent - c_T * hours - lambda_B * overBudget - gamma * c_T * overCap + sum_j w_j s_j.
import { areaTerms, capHours, travelHours } from "./area-terms.js";
import { travelNoiseSd } from "./firm-limits.js";
import { createRng } from "./rng.js";
import {
  C_T_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  type AreaContext,
  type Belief,
  type Profile,
  type UtilityMatrix,
} from "./types.js";

/** Correlation of the rent noise of two areas in one ward, when ModelParams.rentWardCorrelation is absent. */
export const RENT_WARD_CORRELATION = 0.5;
/** Correlation of the travel noise of two areas to one anchor, when ModelParams.travelAnchorCorrelation is absent. */
export const TRAVEL_ANCHOR_CORRELATION = 0.4;

/** Feasible areas by expected utility in the candidate set C, besides the greedy shortlist. */
export const NOISY_CANDIDATES = 40;

const NF = FEATURE_KEYS.length;
const WARD_SALT = 0x5bd1e995;
const ANCHOR_SALT = 0x27d4eb2f;

/** The part of U that is not a feature term. capCoef is gamma * c_T, or its mean when U is taken at the mean parameters. */
export function baseUtility(
  rent: number,
  c: number,
  hours: number,
  lambda: number,
  overBudget: number,
  capCoef: number,
  overCap: number,
): number {
  return -rent - c * hours - lambda * overBudget - capCoef * overCap;
}

/** v plus sum_j w[wOffset + j] * sat[satOffset + j], accumulated in feature order. */
export function addFeatureTerms(
  v: number,
  w: ArrayLike<number>,
  wOffset: number,
  sat: Float64Array,
  satOffset: number,
): number {
  for (let j = 0; j < NF; j++) v += w[wOffset + j]! * sat[satOffset + j]!;
  return v;
}

export function emptyNoisy(): UtilityMatrix["noisy"] {
  return { areaIdx: new Int32Array(0), u: new Float32Array(0) };
}

export function utilityMatrix(u: Float32Array, nSamples: number, nAreas: number): UtilityMatrix {
  return { u, nSamples, nAreas, noisy: emptyNoisy() };
}

/** Noise-free utilities only; util.noisy is empty until attachNoisy. -Infinity where U is undefined (null inputs, disconnected). */
export function noiseFreeUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): UtilityMatrix {
  const nA = ctx.areas.length;
  const { scorable, hours, overBudget, overCap } = areaTerms(ctx, profile);
  const { rent, sat } = ctx;
  const u = new Float32Array(belief.n * nA);
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    const c = belief.theta[row + C_T_INDEX]!;
    const lambda = belief.theta[row + LAMBDA_B_INDEX]!;
    const gammaC = belief.theta[row + GAMMA_INDEX]! * c;
    const out = i * nA;
    for (let a = 0; a < nA; a++) {
      if (!scorable[a]) {
        u[out + a] = -Infinity;
        continue;
      }
      const v = baseUtility(rent[a]!, c, hours[a]!, lambda, overBudget[a]!, gammaC, overCap[a]!);
      u[out + a] = addFeatureTerms(v, belief.theta, row + FEATURE_OFFSET, sat, a * NF);
    }
  }
  return utilityMatrix(u, belief.n, nA);
}

/** Per-area seed so the noise draws z for (sample, area) do not depend on which areas are requested. */
function areaSeed(seed: number, a: number): number {
  return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35)) >>> 0;
}

/** Seed of a shared stream (one ward, one anchor) from its key: FNV-1a of the key mixed with the salted seed. */
function keySeed(seed: number, salt: number, key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return (Math.imul((seed ^ salt) >>> 0, 0x85ebca6b) ^ h) >>> 0;
}

/** n shared normals per key, generated once per call; the same key always gives the same stream. */
function sharedNormals(seed: number, salt: number, n: number): (key: string) => Float64Array {
  const cache = new Map<string, Float64Array>();
  return (key) => {
    let z = cache.get(key);
    if (!z) {
      const rng = createRng(keySeed(seed, salt, key));
      z = new Float64Array(n);
      for (let i = 0; i < n; i++) z[i] = rng.normal();
      cache.set(key, z);
    }
    return z;
  };
}

/**
 * Noisy U for the given areas: rent R exp(sigma z_R - sigma^2 / 2) (mean
 * preserving) and minutes max(1, t + sd(t) z_T). z_R = sqrt(rho_w) z_ward +
 * sqrt(1 - rho_w) z_area and z_T,m = sqrt(rho_a) z_anchor,m + sqrt(1 - rho_a)
 * z_area,m. rho is the correlation between two areas (what a fit on residuals
 * measures), so the loading on the shared draw is its square root. The shared
 * draws come from streams keyed by ward code and anchor id, so an area's draws
 * do not depend on which other areas are requested.
 */
export function noisyUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  areaIdx: readonly number[],
): UtilityMatrix["noisy"] {
  const nC = areaIdx.length;
  const u = new Float32Array(belief.n * nC);
  const terms = areaTerms(ctx, profile);
  const caps = capHours(profile);
  const B = profile.budget?.value;
  const nM = ctx.minutes.length;
  const mins: number[] = new Array(nM).fill(0);
  const rhoW = ctx.rentWardCorrelation ?? RENT_WARD_CORRELATION;
  const rhoA = ctx.travelAnchorCorrelation ?? TRAVEL_ANCHOR_CORRELATION;
  const sharedW = Math.sqrt(rhoW);
  const ownW = Math.sqrt(1 - rhoW);
  const sharedA = Math.sqrt(rhoA);
  const ownA = Math.sqrt(1 - rhoA);
  const wardZ = sharedNormals(seed, WARD_SALT, belief.n);
  const anchorStream = sharedNormals(seed, ANCHOR_SALT, belief.n);
  const anchorZ = profile.anchors.slice(0, nM).map((anchor) => anchorStream(anchor.id));
  for (let col = 0; col < nC; col++) {
    const a = areaIdx[col]!;
    if (!terms.scorable[a]) {
      for (let i = 0; i < belief.n; i++) u[i * nC + col] = -Infinity;
      continue;
    }
    const rng = createRng(areaSeed(seed, a));
    const zWard = wardZ(ctx.areas[a]!.ward_code);
    const sigma = ctx.sigmaRent[a]!;
    const sd = ctx.minutes.map((row) => travelNoiseSd(ctx, a, row[a]!));
    for (let i = 0; i < belief.n; i++) {
      const zR = sharedW * zWard[i]! + ownW * rng.normal();
      const rent = ctx.rent[a]! * Math.exp(sigma * zR - (sigma * sigma) / 2);
      for (let m = 0; m < nM; m++) {
        const zT = sharedA * (anchorZ[m]?.[i] ?? 0) + ownA * rng.normal();
        mins[m] = Math.max(1, ctx.minutes[m]![a]! + sd[m]! * zT);
      }
      const th = travelHours(mins, profile, caps);
      const row = i * PARAM_COUNT;
      const c = belief.theta[row + C_T_INDEX]!;
      const overBudget = B !== undefined ? Math.max(0, rent - B) : 0;
      const v = baseUtility(
        rent,
        c,
        th.hours,
        belief.theta[row + LAMBDA_B_INDEX]!,
        overBudget,
        belief.theta[row + GAMMA_INDEX]! * c,
        th.overCap,
      );
      u[i * nC + col] = addFeatureTerms(v, belief.theta, row + FEATURE_OFFSET, ctx.sat, a * NF);
    }
  }
  return { areaIdx: Int32Array.from(areaIdx), u };
}

/**
 * Weighted expected noise-free utility, for every area or only for `areas`
 * (the result is then aligned to `areas`).
 */
export function expectedUtility(
  util: UtilityMatrix,
  weights: Float64Array,
  areas?: readonly number[],
): Float64Array {
  const nA = util.nAreas;
  const cols = areas ?? Array.from({ length: nA }, (_, a) => a);
  const eu = new Float64Array(cols.length);
  for (let i = 0; i < util.nSamples; i++) {
    const w = weights[i]!;
    if (w === 0) continue;
    const row = i * nA;
    for (let c = 0; c < cols.length; c++) eu[c] = eu[c]! + w * util.u[row + cols[c]!]!;
  }
  return eu;
}

/** The highest weighted expected noise-free utility among `areas`. */
export function bestExpectedUtility(
  util: UtilityMatrix,
  weights: Float64Array,
  areas: readonly number[],
): number {
  const eu = expectedUtility(util, weights, areas);
  let max = -Infinity;
  for (const v of eu) if (v > max) max = v;
  return max;
}

/** Feasible areas with a finite expected utility, highest first, the lower index first on ties. */
export function rankFeasible(eu: Float64Array, feasible: Uint8Array): number[] {
  const idx: number[] = [];
  for (let a = 0; a < eu.length; a++) if (feasible[a] && Number.isFinite(eu[a]!)) idx.push(a);
  return idx.sort((x, y) => eu[y]! - eu[x]! || x - y);
}

/** Feasible areas with the highest expected noise-free utility, at most `top`; `eu` when the caller already has it. */
export function topFeasible(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  top: number,
  eu = expectedUtility(util, weights),
): number[] {
  return rankFeasible(eu, feasible).slice(0, top);
}

/** Indices of the areas flagged in `feasible`, ascending. */
export function feasibleAreas(feasible: Uint8Array): number[] {
  const areas: number[] = [];
  for (let a = 0; a < feasible.length; a++) if (feasible[a]) areas.push(a);
  return areas;
}

/** The best of `areas` under each sample's noise-free utility, the first listed on ties; -1 where none has a finite utility. */
export function bestAreaPerSample(util: UtilityMatrix, areas: readonly number[]): Int32Array {
  const best = new Int32Array(util.nSamples).fill(-1);
  for (let i = 0; i < util.nSamples; i++) {
    let max = -Infinity;
    for (const a of areas) {
      const v = util.u[i * util.nAreas + a]!;
      if (v > max) {
        max = v;
        best[i] = a;
      }
    }
  }
  return best;
}

/** 1 for the samples whose assigned area is `area`. */
export function maskOf(assignment: Int32Array, area: number): Uint8Array {
  const mask = new Uint8Array(assignment.length);
  for (let i = 0; i < assignment.length; i++) mask[i] = assignment[i] === area ? 1 : 0;
  return mask;
}

/** P(column a beats column b) over the rows of a samples-by-columns matrix under the weights; ties count half. */
export function winProbability(
  weights: Float64Array,
  nSamples: number,
  u: Float32Array,
  nCols: number,
  a: number,
  b: number,
): number {
  let p = 0;
  for (let i = 0; i < nSamples; i++) {
    const x = u[i * nCols + a]!;
    const y = u[i * nCols + b]!;
    p += weights[i]! * winScore(x, y);
  }
  return p;
}

function winScore(x: number, y: number): number {
  if (x > y) return 1;
  if (x === y) return 0.5;
  return 0;
}

/** Noise-free P(area a beats area b) under the weights. */
export function pABeatsB(util: UtilityMatrix, weights: Float64Array, a: number, b: number): number {
  return winProbability(weights, util.nSamples, util.u, util.nAreas, a, b);
}
