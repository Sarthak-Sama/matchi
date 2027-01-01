import type { HomeShift } from "./priors.js";
import { createRng } from "./rng.js";
import {
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  HOME_FEATURE_KEYS,
  HOME_OFFSET,
  PARAM_COUNT,
  SAVING_INDEX,
  type Belief,
  type Evidence,
  type FeatureKey,
  type HomeFeatureKey,
  type MagnitudeTier,
  type Rng,
  type WeightKey,
} from "./types.js";

// Median yen value as a share of the monthly budget. Size and condition: the average person values
// 25 m² over 10, and new over 30 years old, at about what the market charges.
export const HOME_WEIGHT_SHARE: Readonly<Record<HomeFeatureKey, number>> = {
  taste: 0.12,
  condition: 0.6,
  room_size: 0.6,
  own_facilities: 0.1,
  shared_space: 0.06,
  wishes: 0.12,
};
export const HOME_WEIGHT_SIGMA = 0.9;
export const HARDLY_MATTERS_PROB = 0.15;
export const HARDLY_MATTERS_SHARE = 0.05;

// What a home weight usually is, in yen a month: hand-set, moved by what choices have taught.
export const usualHomeWeight = (key: HomeFeatureKey, scale: number, shift?: HomeShift): number =>
  scale * HOME_WEIGHT_SHARE[key] * Math.exp(shift?.[key] ?? 0);

// Renters pay about the rent they planned (at home, 2023), so money left under it counts little.
export const SAVING_MEAN = 0.15;
export const SAVING_MEAN_CHEAP = 1.2;
// Steps from the usual renter to "as cheap as possible". Guesses.
const SAVING_MEAN_SAID: Readonly<Record<MagnitudeTier, number>> = {
  low: 0.08,
  medium: 0.3,
  high: 0.45,
  essential: 0.8,
};
export const SAVING_MAX = 1.5;
const SAVING_SIGMA = 0.5;
const DISCOUNT_MEAN = 0.3;
const DISCOUNT_SIGMA = 0.5;

const WEIGHT_SALT = 0x40e5a1d7;
const SAVING_SALT = 0x5a7e4c39;
const DISCOUNT_SALT = 0x2d15c0f3;

export const saysHowMuchSaving = (evidence: Evidence): boolean =>
  (evidence.type === "magnitude" || evidence.type === "direction") && evidence.feature === "saving";

// The saving rate to start from after what was said, or nothing said. Few renters care about it, so
// a plain statement is so far from the usual that weighing it as evidence would take it for a slip.
// The last stated amount counts; a mere "it matters", or "more than size", only where none was.
export function savingMeanSaid(log: readonly Evidence[]): number | undefined {
  let amount: number | undefined;
  let hint: number | undefined;
  for (const item of log) {
    if (item.type === "magnitude" && item.feature === "saving")
      amount = SAVING_MEAN_SAID[item.tier];
    if (item.type === "direction" && item.feature === "saving") {
      hint = SAVING_MEAN_SAID[item.sign === 1 ? "medium" : "low"];
    }
    if (item.type === "compare_importance" && item.more === "saving") {
      hint = SAVING_MEAN_SAID.medium;
    }
  }
  return amount ?? hint;
}

const muOfMean = (mean: number, sigma: number): number => Math.log(mean) - (sigma * sigma) / 2;

function drawSaving(rng: Rng, mu: number): number {
  let value = rng.lognormal(mu, SAVING_SIGMA);
  while (value > SAVING_MAX) value = rng.lognormal(mu, SAVING_SIGMA);
  return value;
}

// Streams of their own, so no draw of an existing neighbourhood session changes.
export function fillHomePrior(
  theta: Float64Array,
  n: number,
  scale: number,
  seed: number,
  savingMean = SAVING_MEAN,
  shift?: HomeShift,
): void {
  const weights = createRng((seed ^ WEIGHT_SALT) >>> 0);
  const saving = createRng((seed ^ SAVING_SALT) >>> 0);
  const discount = createRng((seed ^ DISCOUNT_SALT) >>> 0);
  const savingMu = muOfMean(savingMean, SAVING_SIGMA);
  const discountMu = muOfMean(DISCOUNT_MEAN, DISCOUNT_SIGMA);
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    HOME_FEATURE_KEYS.forEach((key, j) => {
      const z = weights.normal();
      const spike = weights.next() < HARDLY_MATTERS_PROB ? HARDLY_MATTERS_SHARE : 1;
      theta[row + HOME_OFFSET + j] =
        usualHomeWeight(key, scale, shift) * spike * Math.exp(HOME_WEIGHT_SIGMA * z);
    });
    theta[row + SAVING_INDEX] = drawSaving(saving, savingMu);
    theta[row + DISCOUNT_INDEX] = discount.lognormal(discountMu, DISCOUNT_SIGMA);
  }
}

function logLognormal(x: number, mu: number, sigma: number): number {
  const distance = Math.log(x) - mu;
  return -Math.log(x) - (distance * distance) / (2 * sigma * sigma);
}

function logSpikedWeight(weight: number, medianYen: number): number {
  const slab =
    Math.log(1 - HARDLY_MATTERS_PROB) +
    logLognormal(weight, Math.log(medianYen), HOME_WEIGHT_SIGMA);
  const spike =
    Math.log(HARDLY_MATTERS_PROB) +
    logLognormal(weight, Math.log(medianYen * HARDLY_MATTERS_SHARE), HOME_WEIGHT_SIGMA);
  const max = Math.max(slab, spike);
  return max + Math.log(Math.exp(slab - max) + Math.exp(spike - max));
}

export function logHomePriorDensity(belief: Belief, i: number): number {
  const row = i * PARAM_COUNT;
  const saving = belief.theta[row + SAVING_INDEX]!;
  if (saving > SAVING_MAX) return -Infinity;
  let logPrior =
    logLognormal(saving, muOfMean(belief.savingMean ?? SAVING_MEAN, SAVING_SIGMA), SAVING_SIGMA) +
    logLognormal(
      belief.theta[row + DISCOUNT_INDEX]!,
      muOfMean(DISCOUNT_MEAN, DISCOUNT_SIGMA),
      DISCOUNT_SIGMA,
    );
  HOME_FEATURE_KEYS.forEach((key, j) => {
    logPrior += logSpikedWeight(
      belief.theta[row + HOME_OFFSET + j]!,
      usualHomeWeight(key, belief.scale, belief.priors?.homeShift),
    );
  });
  return logPrior;
}

export interface WeightScale {
  param: number;
  // Turns the stored weight into yen a month.
  yenPerUnit(scale: number): number;
  // How large this weight usually is, against a usual area feature.
  size: number;
  // How far a home or an area with plenty of it is above one with little.
  plenty: number;
}

const USUAL_AREA_SHARE = 0.02;
// A home that is cheaper by a tenth of the budget: what "saving money" is worth is read at that size.
const TYPICAL_SAVING_SHARE = 0.1;
const PLENTY = 0.5;
// Half of what lies between an old building and a new one, on the scale photos are read on.
const PLENTY_CONDITION = 0.16;
const ONE = (): number => 1;

export function weightScale(key: WeightKey): WeightScale {
  if (key === "saving") {
    const usual = TYPICAL_SAVING_SHARE * Math.exp(muOfMean(SAVING_MEAN, SAVING_SIGMA));
    return {
      param: SAVING_INDEX,
      yenPerUnit: (scale) => TYPICAL_SAVING_SHARE * scale,
      size: usual / USUAL_AREA_SHARE,
      plenty: PLENTY,
    };
  }
  const home = HOME_FEATURE_KEYS.indexOf(key as HomeFeatureKey);
  if (home >= 0) {
    return {
      param: HOME_OFFSET + home,
      yenPerUnit: ONE,
      size: HOME_WEIGHT_SHARE[key as HomeFeatureKey] / USUAL_AREA_SHARE,
      plenty: key === "condition" ? PLENTY_CONDITION : PLENTY,
    };
  }
  return {
    param: FEATURE_OFFSET + FEATURE_KEYS.indexOf(key as FeatureKey),
    yenPerUnit: ONE,
    size: 1,
    plenty: PLENTY,
  };
}

export const isHomeWeight = (key: WeightKey): boolean => weightScale(key).param >= HOME_OFFSET;
