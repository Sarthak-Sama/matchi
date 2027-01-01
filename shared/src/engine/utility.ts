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

export const RENT_WARD_CORRELATION = 0.5;
export const TRAVEL_ANCHOR_CORRELATION = 0.4;

export const NOISY_CANDIDATES = 40;

const FEATURE_COUNT = FEATURE_KEYS.length;
const WARD_SALT = 0x5bd1e995;
const ANCHOR_SALT = 0x27d4eb2f;

export function baseUtility(
  rent: number,
  timeValue: number,
  hours: number,
  lambda: number,
  overBudget: number,
  capCoef: number,
  overCap: number,
): number {
  return -rent - timeValue * hours - lambda * overBudget - capCoef * overCap;
}

export function addFeatureTerms(
  value: number,
  weights: ArrayLike<number>,
  weightOffset: number,
  sat: Float64Array,
  satOffset: number,
): number {
  for (let j = 0; j < FEATURE_COUNT; j++) {
    value += weights[weightOffset + j]! * sat[satOffset + j]!;
  }
  return value;
}

export function emptyNoisy(): UtilityMatrix["noisy"] {
  return { areaIdx: new Int32Array(0), u: new Float32Array(0) };
}

export function utilityMatrix(u: Float32Array, nSamples: number, nAreas: number): UtilityMatrix {
  return { u, nSamples, nAreas, noisy: emptyNoisy() };
}

// Fourteen megabytes and tens of milliseconds, and a talk about homes hardly needs it: worked out
// when first read, and again if it is read after release().
export function noiseFreeUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
): UtilityMatrix {
  let u: Float32Array | null = null;
  return {
    get u() {
      return (u ??= areaValues(belief, ctx, profile));
    },
    release() {
      u = null;
    },
    nSamples: belief.n,
    nAreas: ctx.areas.length,
    noisy: emptyNoisy(),
  };
}

function areaValues(belief: Belief, ctx: AreaContext, profile: Profile): Float32Array {
  const areaCount = ctx.areas.length;
  const { scorable, hours, overBudget, overCap } = areaTerms(ctx, profile);
  const { rent, sat } = ctx;
  const { theta } = belief;
  const u = new Float32Array(belief.n * areaCount).fill(-Infinity);
  const scored = feasibleAreas(scorable);
  // Four areas at a time: each sum waits for its own last step, so four go on side by side.
  const even = scored.length - (scored.length % 4);
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    const timeValue = theta[row + C_T_INDEX]!;
    const lambda = theta[row + LAMBDA_B_INDEX]!;
    const capCoef = theta[row + GAMMA_INDEX]! * timeValue;
    const uRow = i * areaCount;
    const base = (a: number): number =>
      baseUtility(rent[a]!, timeValue, hours[a]!, lambda, overBudget[a]!, capCoef, overCap[a]!);
    for (let s = 0; s < even; s += 4) {
      const a = scored[s]!;
      const b = scored[s + 1]!;
      const c = scored[s + 2]!;
      const d = scored[s + 3]!;
      let ofA = base(a);
      let ofB = base(b);
      let ofC = base(c);
      let ofD = base(d);
      for (let j = 0; j < FEATURE_COUNT; j++) {
        const weight = theta[row + FEATURE_OFFSET + j]!;
        ofA += weight * sat[a * FEATURE_COUNT + j]!;
        ofB += weight * sat[b * FEATURE_COUNT + j]!;
        ofC += weight * sat[c * FEATURE_COUNT + j]!;
        ofD += weight * sat[d * FEATURE_COUNT + j]!;
      }
      u[uRow + a] = ofA;
      u[uRow + b] = ofB;
      u[uRow + c] = ofC;
      u[uRow + d] = ofD;
    }
    for (let s = even; s < scored.length; s++) {
      const a = scored[s]!;
      u[uRow + a] = addFeatureTerms(base(a), theta, row + FEATURE_OFFSET, sat, a * FEATURE_COUNT);
    }
  }
  return u;
}

function areaSeed(seed: number, a: number): number {
  return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35)) >>> 0;
}

export function keySeed(seed: number, salt: number, key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  return (Math.imul((seed ^ salt) >>> 0, 0x85ebca6b) ^ hash) >>> 0;
}

function sharedNormals(
  seed: number,
  salt: number,
  sampleCount: number,
): (key: string) => Float64Array {
  const cache = new Map<string, Float64Array>();
  return (key) => {
    let normals = cache.get(key);
    if (!normals) {
      const rng = createRng(keySeed(seed, salt, key));
      normals = new Float64Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) normals[i] = rng.normal();
      cache.set(key, normals);
    }
    return normals;
  };
}

// Draws are keyed by ward code, anchor id and area id, never by position in areaIdx.
export function noisyUtilities(
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  areaIdx: readonly number[],
): UtilityMatrix["noisy"] {
  const columnCount = areaIdx.length;
  const u = new Float32Array(belief.n * columnCount);
  const terms = areaTerms(ctx, profile);
  const caps = capHours(profile);
  const budget = profile.budget?.value;
  const anchorCount = ctx.minutes.length;
  const noisyMinutes: number[] = new Array(anchorCount).fill(0);
  const wardCorrelation = ctx.rentWardCorrelation ?? RENT_WARD_CORRELATION;
  const anchorCorrelation = ctx.travelAnchorCorrelation ?? TRAVEL_ANCHOR_CORRELATION;
  const sharedWardLoading = Math.sqrt(wardCorrelation);
  const ownRentLoading = Math.sqrt(1 - wardCorrelation);
  const sharedAnchorLoading = Math.sqrt(anchorCorrelation);
  const ownTravelLoading = Math.sqrt(1 - anchorCorrelation);
  const wardNormals = sharedNormals(seed, WARD_SALT, belief.n);
  const anchorStream = sharedNormals(seed, ANCHOR_SALT, belief.n);
  const anchorNormals = profile.anchors
    .slice(0, anchorCount)
    .map((anchor) => anchorStream(anchor.id));
  for (let col = 0; col < columnCount; col++) {
    const a = areaIdx[col]!;
    if (!terms.scorable[a]) {
      for (let i = 0; i < belief.n; i++) u[i * columnCount + col] = -Infinity;
      continue;
    }
    const rng = createRng(areaSeed(seed, a));
    const wardNormal = wardNormals(ctx.areas[a]!.ward_code);
    const sigma = ctx.sigmaRent[a]!;
    const travelSd = ctx.minutes.map((row) => travelNoiseSd(ctx, a, row[a]!));
    for (let i = 0; i < belief.n; i++) {
      const rentNoise = sharedWardLoading * wardNormal[i]! + ownRentLoading * rng.normal();
      const rent = ctx.rent[a]! * Math.exp(sigma * rentNoise - (sigma * sigma) / 2);
      for (let m = 0; m < anchorCount; m++) {
        const travelNoise =
          sharedAnchorLoading * (anchorNormals[m]?.[i] ?? 0) + ownTravelLoading * rng.normal();
        noisyMinutes[m] = Math.max(1, ctx.minutes[m]![a]! + travelSd[m]! * travelNoise);
      }
      const travel = travelHours(noisyMinutes, profile, caps);
      const row = i * PARAM_COUNT;
      const timeValue = belief.theta[row + C_T_INDEX]!;
      const overBudget = budget !== undefined ? Math.max(0, rent - budget) : 0;
      const base = baseUtility(
        rent,
        timeValue,
        travel.hours,
        belief.theta[row + LAMBDA_B_INDEX]!,
        overBudget,
        belief.theta[row + GAMMA_INDEX]! * timeValue,
        travel.overCap,
      );
      u[i * columnCount + col] = addFeatureTerms(
        base,
        belief.theta,
        row + FEATURE_OFFSET,
        ctx.sat,
        a * FEATURE_COUNT,
      );
    }
  }
  return { areaIdx: Int32Array.from(areaIdx), u };
}

export function expectedUtility(
  util: UtilityMatrix,
  weights: Float64Array,
  areas?: readonly number[],
): Float64Array {
  const { u, nAreas: areaCount } = util;
  const columns = areas ?? Array.from({ length: areaCount }, (_, a) => a);
  const expected = new Float64Array(columns.length);
  for (let i = 0; i < util.nSamples; i++) {
    const weight = weights[i]!;
    if (weight === 0) continue;
    const row = i * areaCount;
    for (let c = 0; c < columns.length; c++) {
      expected[c] = expected[c]! + weight * u[row + columns[c]!]!;
    }
  }
  return expected;
}

export function bestExpectedUtility(
  util: UtilityMatrix,
  weights: Float64Array,
  areas: readonly number[],
): number {
  const expected = expectedUtility(util, weights, areas);
  let max = -Infinity;
  for (const value of expected) if (value > max) max = value;
  return max;
}

export function rankFeasible(expected: Float64Array, feasible: Uint8Array): number[] {
  const ranked: number[] = [];
  for (let a = 0; a < expected.length; a++) {
    if (feasible[a] && Number.isFinite(expected[a]!)) ranked.push(a);
  }
  return ranked.sort((x, y) => expected[y]! - expected[x]! || x - y);
}

export function topFeasible(
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  top: number,
  expected = expectedUtility(util, weights),
): number[] {
  return rankFeasible(expected, feasible).slice(0, top);
}

export function feasibleAreas(feasible: Uint8Array): number[] {
  const areas: number[] = [];
  for (let a = 0; a < feasible.length; a++) if (feasible[a]) areas.push(a);
  return areas;
}

export function bestAreaPerSample(util: UtilityMatrix, areas: readonly number[]): Int32Array {
  const { u } = util;
  const best = new Int32Array(util.nSamples).fill(-1);
  for (let i = 0; i < util.nSamples; i++) {
    let max = -Infinity;
    for (const a of areas) {
      const value = u[i * util.nAreas + a]!;
      if (value > max) {
        max = value;
        best[i] = a;
      }
    }
  }
  return best;
}

export function maskOf(assignment: Int32Array, area: number): Uint8Array {
  const mask = new Uint8Array(assignment.length);
  for (let i = 0; i < assignment.length; i++) mask[i] = assignment[i] === area ? 1 : 0;
  return mask;
}

export function winProbability(
  weights: Float64Array,
  nSamples: number,
  u: Float32Array,
  nCols: number,
  a: number,
  b: number,
): number {
  let probability = 0;
  for (let i = 0; i < nSamples; i++) {
    probability += weights[i]! * winScore(u[i * nCols + a]!, u[i * nCols + b]!);
  }
  return probability;
}

function winScore(x: number, y: number): number {
  if (x > y) return 1;
  if (x === y) return 0.5;
  return 0;
}

export function pABeatsB(util: UtilityMatrix, weights: Float64Array, a: number, b: number): number {
  return winProbability(weights, util.nSamples, util.u, util.nAreas, a, b);
}
