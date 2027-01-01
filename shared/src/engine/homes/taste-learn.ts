import {
  SOURCE_EPSILON,
  STRENGTH_ALPHA,
  type HomeVector,
  type LoggedEvidence,
  type TasteSpace,
  type TasteView,
} from "../types.js";
import { normalCdf } from "./noise.js";

const STATED_PULL = 1.5;
const PRIOR_SPREAD = 4;
// Taps are noisy, so once a word is stated they move the best guess on a shorter leash.
const STATED_LEASH = 0.25;
const MAX_ROUNDS = 40;
const MAX_HALVINGS = 12;
const SETTLED = 1e-9;

export interface StatedWord {
  word: string;
  sign: 1 | -1;
}

export interface Column {
  column: number;
  pull: number;
}

// The person's direction: its best guess and the lower triangle L of its covariance LLᵀ.
export interface Direction {
  mean: Float64Array;
  root: Float64Array;
}

type Seen = Pick<NonNullable<HomeVector["look"]>, "z" | "words">;

// One look taken over others. The first was the chosen one.
interface Choice {
  looks: readonly Seen[];
  weight: number;
  // How often such an answer is a slip.
  lapse: number;
}

const byId = (a: LoggedEvidence, b: LoggedEvidence): number => {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
};

// Applied in id order, like all evidence. What was said last about a word stands.
export function statedWords(log: readonly LoggedEvidence[]): StatedWord[] {
  const stated = new Map<string, StatedWord>();
  for (const item of [...log].sort(byId)) {
    if (item.type !== "style_word") continue;
    stated.delete(item.word);
    stated.set(item.word, { word: item.word, sign: item.sign });
  }
  return [...stated.values()];
}

export const columnsOf = (space: TasteSpace, words: readonly StatedWord[]): Column[] =>
  words.flatMap(({ word, sign }) => {
    const column = space.words.indexOf(word);
    return column < 0 ? [] : [{ column, pull: STATED_PULL * sign }];
  });

// A look numbered in another space means nothing here.
function choicesIn(space: TasteSpace, item: LoggedEvidence): Choice[] {
  const weight = STRENGTH_ALPHA[item.strength];
  const lapse = SOURCE_EPSILON[item.source ?? "text"];
  const fits = ({ z, words }: Seen): boolean =>
    z.length === space.dims && words.length === space.words.length;
  if (item.type === "pick_style" && item.space === space.spaceId) {
    const rejected = item.rejected.filter(fits);
    if (rejected.length === 0) return [];
    return item.chosen
      .filter(fits)
      .map((chosen) => ({ looks: [chosen, ...rejected], weight, lapse }));
  }
  if (item.type === "reject_home" && item.reason === "looks") {
    const { look } = item.home;
    if (look?.space !== space.spaceId || !fits(look)) return [];
    // Turned down for its looks: they would rather have a home of average looks.
    const average = { z: look.z.map(() => 0), words: look.words.map(() => 0) };
    return [{ looks: [average, look], weight, lapse }];
  }
  return [];
}

type Matrix = Float64Array;

// The lower triangle L with LLᵀ = matrix, which must be positive definite.
export function choleskyOf(matrix: ArrayLike<number>, n: number): Matrix {
  const lower = new Float64Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= r; c++) {
      let sum = matrix[r * n + c]!;
      for (let k = 0; k < c; k++) sum -= lower[r * n + k]! * lower[c * n + k]!;
      lower[r * n + c] = r === c ? Math.sqrt(sum) : sum / lower[c * n + c]!;
    }
  }
  return lower;
}

export function solveWith(lower: Matrix, target: ArrayLike<number>): Float64Array {
  const n = target.length;
  const out = Float64Array.from(target);
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < r; k++) out[r] = out[r]! - lower[r * n + k]! * out[k]!;
    out[r] = out[r]! / lower[r * n + r]!;
  }
  for (let r = n - 1; r >= 0; r--) {
    for (let k = r + 1; k < n; k++) out[r] = out[r]! - lower[k * n + r]! * out[k]!;
    out[r] = out[r]! / lower[r * n + r]!;
  }
  return out;
}

function inverseWith(lower: Matrix, n: number): Matrix {
  const inverse = new Float64Array(n * n);
  for (let c = 0; c < n; c++) {
    const unit = Float64Array.from({ length: n }, (_, r) => Number(r === c));
    solveWith(lower, unit).forEach((value, r) => (inverse[r * n + c] = value));
  }
  return inverse;
}

interface Fit {
  mean: Float64Array;
  precision: Matrix;
  // How well this explains every choice, averaged over what the direction could be.
  logEvidence: number;
}

interface Slope {
  value: number;
  gradient: Float64Array;
  precision: Matrix;
}

// Newton's method. Each choice counts by how likely it is not to be a slip.
function fitChoices(
  { dims }: TasteSpace,
  columns: readonly Column[],
  choices: readonly Choice[],
): Fit {
  const variance = (PRIOR_SPREAD / dims) * (columns.length > 0 ? STATED_LEASH : 1);
  const stated = choices.map(({ looks }) =>
    looks.map(({ words }) =>
      columns.reduce((sum, { column, pull }) => sum + pull * words[column]!, 0),
    ),
  );
  const sharesAt = (w: Float64Array, c: number): number[] => {
    const scores = choices[c]!.looks.map(({ z }, l) =>
      z.reduce((sum, value, k) => sum + value * w[k]!, stated[c]![l]!),
    );
    const top = Math.max(...scores);
    const powers = scores.map((score) => Math.exp(score - top));
    const total = powers.reduce((sum, power) => sum + power, 0);
    return powers.map((power) => power / total);
  };
  const valueAt = (w: Float64Array): number =>
    choices.reduce(
      (sum, { weight, lapse }, c) =>
        sum + weight * Math.log((1 - lapse) * sharesAt(w, c)[0]! + lapse),
      -w.reduce((sum, value) => sum + value * value, 0) / (2 * variance),
    );
  const slopeAt = (w: Float64Array): Slope => {
    const gradient = w.map((value) => -value / variance);
    const precision = new Float64Array(dims * dims);
    for (let k = 0; k < dims; k++) precision[k * dims + k] = 1 / variance;
    choices.forEach(({ looks, weight, lapse }, c) => {
      const shares = sharesAt(w, c);
      const meant = (1 - lapse) * shares[0]!;
      const counts = weight * (meant / (meant + lapse));
      const middle = Float64Array.from({ length: dims }, (_, k) =>
        looks.reduce((sum, { z }, l) => sum + shares[l]! * z[k]!, 0),
      );
      for (let r = 0; r < dims; r++) {
        gradient[r] = gradient[r]! + counts * (looks[0]!.z[r]! - middle[r]!);
        for (let k = 0; k < dims; k++) {
          const spread = looks.reduce(
            (sum, { z }, l) => sum + shares[l]! * (z[r]! - middle[r]!) * (z[k]! - middle[k]!),
            0,
          );
          precision[r * dims + k] = precision[r * dims + k]! + counts * spread;
        }
      }
    });
    return { value: valueAt(w), gradient, precision };
  };

  let mean = new Float64Array(dims);
  let slope = slopeAt(mean);
  for (let round = 0; round < MAX_ROUNDS && choices.length > 0; round++) {
    const step = solveWith(choleskyOf(slope.precision, dims), slope.gradient);
    if (step.every((value) => Math.abs(value) < SETTLED)) break;
    let share = 1;
    let next = mean.map((value, k) => value + step[k]!);
    for (let h = 0; h < MAX_HALVINGS && valueAt(next) < slope.value; h++) {
      share /= 2;
      next = mean.map((value, k) => value + share * step[k]!);
    }
    if (valueAt(next) < slope.value) break;
    mean = next;
    slope = slopeAt(mean);
  }
  const lower = choleskyOf(slope.precision, dims);
  let logEvidence = slope.value;
  for (let k = 0; k < dims; k++) {
    logEvidence -= Math.log(lower[k * dims + k]!) + Math.log(variance) / 2;
  }
  return { mean, precision: slope.precision, logEvidence };
}

const fitLog = (space: TasteSpace, log: readonly LoggedEvidence[], also: Choice[] = []): Fit =>
  fitChoices(space, columnsOf(space, statedWords(log)), [
    ...[...log].sort(byId).flatMap((item) => choicesIn(space, item)),
    ...also,
  ]);

export function learnDirection(space: TasteSpace, log: readonly LoggedEvidence[]): Direction {
  const { dims } = space;
  const { mean, precision } = fitLog(space, log);
  // The leash limits what taps teach, not how much a word leaves unsaid: without this, one word
  // would pass for nearly all of someone's taste.
  if (columnsOf(space, statedWords(log)).length > 0) {
    const surplus = (1 / STATED_LEASH - 1) * (dims / PRIOR_SPREAD);
    for (let k = 0; k < dims; k++) precision[k * dims + k] = precision[k * dims + k]! - surplus;
  }
  return { mean, root: choleskyOf(inverseWith(choleskyOf(precision, dims), dims), dims) };
}

// How many photos they picked on purpose.
export const tapsIn = (log: readonly LoggedEvidence[]): number =>
  log.reduce(
    (sum, item) =>
      item.type === "pick_style" && item.source !== "implicit" ? sum + item.chosen.length : sum,
    0,
  );

const WORDS_NAMED = 3;
const SURE_ENOUGH = 0.8;

// The words nearest to what taps taught, surest first.
export function leaningOf(
  space: TasteSpace,
  { mean, root }: Direction,
  stated: readonly StatedWord[],
): TasteView["leaning"] {
  const { dims, words, covariance } = space;
  const side = dims + words.length;
  const said = new Set(stated.map(({ word }) => word));
  return words
    .flatMap((word, w): TasteView["leaning"] => {
      if (said.has(word)) return [];
      const along = Float64Array.from({ length: dims }, (_, k) => covariance[k * side + dims + w]!);
      let variance = 0;
      for (let j = 0; j < dims; j++) {
        let sum = 0;
        for (let k = j; k < dims; k++) sum += root[k * dims + j]! * along[k]!;
        variance += sum * sum;
      }
      const lean = along.reduce((sum, value, k) => sum + value * mean[k]!, 0);
      const sureness = variance > 0 ? normalCdf(Math.abs(lean) / Math.sqrt(variance)) : 0;
      return sureness < SURE_ENOUGH ? [] : [{ word, sign: lean > 0 ? 1 : -1, sureness }];
    })
    .sort((a, b) => b.sureness - a.sureness)
    .slice(0, WORDS_NAMED);
}

export interface TasteSurprise {
  p: number;
  surprising: boolean;
  conflictsWith?: string;
}

const PICK_SURPRISE = 0.5;
const TWO_OUTCOME_SURPRISE = 0.15;
const MIN_CONFLICT_GAIN = 0.1;

type Odds = (others: readonly LoggedEvidence[]) => number;

// How likely this answer was, given the others.
function oddsOf(space: TasteSpace, item: LoggedEvidence): Odds | null {
  if (item.type === "style_word") {
    if (!space.words.includes(item.word)) return null;
    return (others) => {
      const rest = others.filter((o) => o.type !== "style_word" || o.word !== item.word);
      const flipped: LoggedEvidence = { ...item, sign: item.sign === 1 ? -1 : 1 };
      const gap =
        fitLog(space, [...rest, flipped]).logEvidence - fitLog(space, [...rest, item]).logEvidence;
      return 1 / (1 + Math.exp(gap));
    };
  }
  const choices = choicesIn(space, item).map((choice) => ({ ...choice, weight: 1, lapse: 0 }));
  if (choices.length === 0) return null;
  return (others) =>
    Math.min(
      1,
      Math.exp(fitLog(space, others, choices).logEvidence - fitLog(space, others).logEvidence),
    );
}

function surprisingBelow(item: LoggedEvidence): number {
  // Lingering on a photo is no statement, and flipping a word is meant to overrule what taps say.
  if (item.source === "implicit") return 0;
  if (item.type === "style_word") return item.source === "tap" ? 0 : TWO_OUTCOME_SURPRISE;
  if (item.type !== "pick_style") return TWO_OUTCOME_SURPRISE;
  return PICK_SURPRISE / (item.rejected.length + 1) ** item.chosen.length;
}

// Whether an answer about looks goes against the earlier ones, and which of them most. Null when
// it says nothing about looks in this space.
export function tasteSurprise(
  space: TasteSpace | null,
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
): TasteSurprise | null {
  const odds = space && oddsOf(space, item);
  if (!odds) return null;
  const p = odds(others);
  if (p >= surprisingBelow(item)) return { p, surprising: false };
  let conflictsWith: string | undefined;
  let bestGain = MIN_CONFLICT_GAIN * p;
  for (const other of others) {
    if (other.source === "implicit" || !oddsOf(space, other)) continue;
    const gain = odds(others.filter((o) => o !== other)) - p;
    if (gain > bestGain) {
      bestGain = gain;
      conflictsWith = other.id;
    }
  }
  return conflictsWith === undefined
    ? { p, surprising: true }
    : { p, surprising: true, conflictsWith };
}
