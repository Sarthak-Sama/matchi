import type { KernelScope } from "./evidence-kernels.js";
import {
  C_T_INDEX,
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  HOME_FEATURE_KEYS,
  HOME_OFFSET,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  RejectReasonSchema,
  SAVING_INDEX,
  type Evidence,
  type HomeFeatureKey,
  type HomeVector,
  type RejectReason,
} from "./types.js";

const AREA_COUNT = FEATURE_KEYS.length;
const WALK = FEATURE_KEYS.indexOf("station_walk");
const REASONS = RejectReasonSchema.options;

const homeTerm = (
  theta: Float64Array,
  row: number,
  sat: ArrayLike<number>,
  key: HomeFeatureKey,
) => {
  const j = HOME_FEATURE_KEYS.indexOf(key);
  return theta[row + HOME_OFFSET + j]! * sat[AREA_COUNT + j]!;
};

const moneyTerm = (theta: Float64Array, row: number, home: HomeVector): number =>
  theta[row + SAVING_INDEX]! * home.savedYen -
  theta[row + LAMBDA_B_INDEX]! * home.overBudgetYen -
  home.onceYen +
  theta[row + DISCOUNT_INDEX]! * home.oddYen;

const travelTerm = (theta: Float64Array, row: number, home: HomeVector): number =>
  -theta[row + C_T_INDEX]! * (home.hours + theta[row + GAMMA_INDEX]! * home.overCapHours);

function areaTerm(theta: Float64Array, row: number, sat: ArrayLike<number>): number {
  let value = 0;
  for (let j = 0; j < AREA_COUNT; j++) {
    if (j !== WALK) value += theta[row + FEATURE_OFFSET + j]! * sat[j]!;
  }
  return value;
}

// The value of a home in yen a month, for the person at `row` of theta.
export function homeValue(theta: Float64Array, row: number, home: HomeVector): number {
  let value = moneyTerm(theta, row, home) + travelTerm(theta, row, home);
  for (let j = 0; j < AREA_COUNT; j++) value += theta[row + FEATURE_OFFSET + j]! * home.sat[j]!;
  for (let j = 0; j < HOME_FEATURE_KEYS.length; j++) {
    value += theta[row + HOME_OFFSET + j]! * home.sat[AREA_COUNT + j]!;
  }
  return value;
}

function reasonTerm(
  reason: RejectReason,
  theta: Float64Array,
  row: number,
  home: HomeVector,
): number {
  switch (reason) {
    case "cost":
      return moneyTerm(theta, row, home);
    case "too_far":
      return travelTerm(theta, row, home) + theta[row + FEATURE_OFFSET + WALK]! * home.sat[WALK]!;
    case "looks":
      return homeTerm(theta, row, home.sat, "taste");
    case "too_small":
      return homeTerm(theta, row, home.sat, "room_size");
    case "condition":
      return homeTerm(theta, row, home.sat, "condition");
    case "shared":
      return (
        homeTerm(theta, row, home.sat, "own_facilities") +
        homeTerm(theta, row, home.sat, "shared_space")
      );
    case "area":
      return areaTerm(theta, row, home.sat);
  }
}

// How likely this person takes the first home of the set.
function firstChosen(values: readonly number[], beta: number): number {
  const max = Math.max(...values);
  let sum = 0;
  for (const value of values) sum += Math.exp((value - max) / beta);
  return Math.exp((values[0]! - max) / beta) / sum;
}

export function chooseHome(
  evidence: Extract<Evidence, { type: "choose_home" }>,
  { belief, beta, out }: KernelScope,
): void {
  const homes = [evidence.chosen, ...evidence.over];
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    out[i] = firstChosen(
      homes.map((home) => homeValue(belief.theta, row, home)),
      beta,
    );
  }
}

function reasonProbability(
  reason: RejectReason,
  rejected: HomeVector,
  others: readonly HomeVector[],
  theta: Float64Array,
  row: number,
  beta: number,
): number {
  let own = 0;
  let sum = 0;
  let max = 0;
  const shortfalls = REASONS.map((candidate) => {
    const mine = reasonTerm(candidate, theta, row, rejected);
    let best = mine;
    for (const other of others) best = Math.max(best, reasonTerm(candidate, theta, row, other));
    const shortfall = (best - mine) / beta;
    max = Math.max(max, shortfall);
    return shortfall;
  });
  for (const [r, candidate] of REASONS.entries()) {
    const share = Math.exp(shortfalls[r]! - max);
    sum += share;
    if (candidate === reason) own = share;
  }
  return own / sum;
}

export function rejectHome(
  evidence: Extract<Evidence, { type: "reject_home" }>,
  { belief, beta, out }: KernelScope,
): void {
  const homes = [evidence.home, ...evidence.set];
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    const refused =
      1 -
      firstChosen(
        homes.map((home) => homeValue(belief.theta, row, home)),
        beta,
      );
    const why =
      evidence.reason === undefined
        ? 1
        : reasonProbability(evidence.reason, evidence.home, evidence.set, belief.theta, row, beta);
    out[i] = refused * why;
  }
}
