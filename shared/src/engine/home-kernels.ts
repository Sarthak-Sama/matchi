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

// homeValue for everyone at once. A number that is zero adds nothing, so it is left out, and the
// rest are added in the same order: the sums are the same to the last bit.
export function homeValues(
  theta: Float64Array,
  n: number,
  home: HomeVector,
  out: Float64Array = new Float64Array(n),
): Float64Array {
  const params: number[] = [];
  const numbers: number[] = [];
  const add = (param: number, value: number): void => {
    if (value === 0) return;
    params.push(param);
    numbers.push(value);
  };
  for (let j = 0; j < AREA_COUNT; j++) add(FEATURE_OFFSET + j, home.sat[j]!);
  for (let j = 0; j < HOME_FEATURE_KEYS.length; j++)
    add(HOME_OFFSET + j, home.sat[AREA_COUNT + j]!);
  const param = Int32Array.from(params);
  const number = Float64Array.from(numbers);
  const { length } = param;
  const { savedYen, overBudgetYen, onceYen, oddYen, hours, overCapHours } = home;
  for (let i = 0, row = 0; i < n; i++, row += PARAM_COUNT) {
    const money =
      theta[row + SAVING_INDEX]! * savedYen -
      theta[row + LAMBDA_B_INDEX]! * overBudgetYen -
      onceYen +
      theta[row + DISCOUNT_INDEX]! * oddYen;
    let value =
      money + -theta[row + C_T_INDEX]! * (hours + theta[row + GAMMA_INDEX]! * overCapHours);
    for (let k = 0; k < length; k++) value += theta[row + param[k]!]! * number[k]!;
    out[i] = value;
  }
  return out;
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
  const homes = [evidence.chosen, ...evidence.over].map((home) =>
    homeValues(belief.theta, belief.n, home),
  );
  const values = new Array<number>(homes.length).fill(0);
  for (let i = 0; i < belief.n; i++) {
    for (let h = 0; h < homes.length; h++) values[h] = homes[h]![i]!;
    out[i] = firstChosen(values, beta);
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
  const homes = [evidence.home, ...evidence.set].map((home) =>
    homeValues(belief.theta, belief.n, home),
  );
  const values = new Array<number>(homes.length).fill(0);
  for (let i = 0; i < belief.n; i++) {
    const row = i * PARAM_COUNT;
    for (let h = 0; h < homes.length; h++) values[h] = homes[h]![i]!;
    const refused = 1 - firstChosen(values, beta);
    const why =
      evidence.reason === undefined
        ? 1
        : reasonProbability(evidence.reason, evidence.home, evidence.set, belief.theta, row, beta);
    out[i] = refused * why;
  }
}
