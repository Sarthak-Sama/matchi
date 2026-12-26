import { createRng } from "../rng.js";
import type { LoggedEvidence, TasteSpace, TasteView } from "../types.js";
import { keySeed } from "../utility.js";
import { SHARE_HOUSE, YES, type Catalog } from "./inventory.js";
import { normalCdf } from "./noise.js";
import { factReader } from "./wishes.js";

const STATED_PULL = 1.5;
const PRIOR_SPREAD = 4;
const STATED_LEASH = 0.25;
const TASTE_SALT = 0x7a57e001;

// How unsure one photo leaves us, as a share of how much homes differ.
const PHOTO_SPREAD = 0.5;
const NO_PHOTO_SPREAD = 1;
const HINTED_SPREAD = 0.8;
const PROBABLY_MODERN_YEAR = 2013;

export interface StatedWord {
  word: string;
  sign: 1 | -1;
}

// What a home looks like, as far as we know.
export interface Look {
  z: Float32Array | null;
  words: ArrayLike<number> | null;
  spread: number;
}

// The person's direction: its best guess and the lower triangle L of its covariance LLᵀ.
interface Direction {
  mean: Float64Array;
  root: Float64Array;
}

export interface Taste {
  space: TasteSpace;
  columns: { column: number; pull: number }[];
  direction: Direction;
  // One taste per particle, already divided by its own scale: weights over (z, stated words).
  draws: Float64Array;
  width: number;
  particles: number;
  // The same for the average person, with the spread of what is not known about them.
  meanScale: number;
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

// Photo taps will move the mean and tighten the root; words only shorten the leash.
function directionOf(dims: number, anyStated: boolean): Direction {
  const variance = (PRIOR_SPREAD / dims) * (anyStated ? STATED_LEASH : 1);
  const root = new Float64Array(dims * dims);
  for (let k = 0; k < dims; k++) root[k * dims + k] = Math.sqrt(variance);
  return { mean: new Float64Array(dims), root };
}

export function readTaste(
  space: TasteSpace | null,
  log: readonly LoggedEvidence[],
  seed: number,
  particles: number,
): Taste | null {
  if (!space) return null;
  const { dims } = space;
  const columns = statedWords(log).flatMap(({ word, sign }) => {
    const index = space.words.indexOf(word);
    return index < 0 ? [] : [{ column: index, pull: STATED_PULL * sign }];
  });
  const width = dims + columns.length;
  const direction = directionOf(dims, columns.length > 0);
  const covariance = covarianceOf(space, columns);
  const draws = new Float64Array(particles * width);
  const a = new Float64Array(width);
  columns.forEach(({ pull }, c) => (a[dims + c] = pull));
  for (let i = 0; i < particles; i++) {
    drawDirection(direction, dims, createRng(keySeed(seed, TASTE_SALT, String(i))), a);
    const scale = Math.sqrt(quadratic(covariance, a));
    for (let k = 0; k < width; k++) draws[i * width + k] = scale > 0 ? a[k]! / scale : 0;
  }
  return {
    space,
    columns,
    direction,
    draws,
    width,
    particles,
    meanScale: expectedScale(covariance, direction, columns, dims),
  };
}

function drawDirection(
  direction: Direction,
  dims: number,
  rng: ReturnType<typeof createRng>,
  a: Float64Array,
): void {
  const e = Float64Array.from({ length: dims }, () => rng.normal());
  for (let k = 0; k < dims; k++) {
    let value = direction.mean[k]!;
    for (let j = 0; j <= k; j++) value += direction.root[k * dims + j]! * e[j]!;
    a[k] = value;
  }
}

// The reference spread of (z, the stated words), cut out of the space's own.
function covarianceOf(space: TasteSpace, columns: Taste["columns"]): Float64Array {
  const side = space.dims + space.words.length;
  const picked = [
    ...Array.from({ length: space.dims }, (_, k) => k),
    ...columns.map(({ column }) => space.dims + column),
  ];
  return Float64Array.from(
    picked.flatMap((row) => picked.map((col) => space.covariance[row * side + col]!)),
  );
}

function quadratic(matrix: Float64Array, a: Float64Array): number {
  const n = a.length;
  let sum = 0;
  for (let r = 0; r < n; r++) {
    let row = 0;
    for (let c = 0; c < n; c++) row += matrix[r * n + c]! * a[c]!;
    sum += a[r]! * row;
  }
  return Math.max(0, sum);
}

// The root mean square of a'Ra over the particles: a'Ra at the mean plus trace(R Σ).
function expectedScale(
  covariance: Float64Array,
  direction: Direction,
  columns: Taste["columns"],
  dims: number,
): number {
  const width = dims + columns.length;
  const mean = Float64Array.from([...direction.mean, ...columns.map(({ pull }) => pull)]);
  let sum = quadratic(covariance, mean);
  for (let r = 0; r < dims; r++) {
    for (let c = 0; c < dims; c++) {
      sum += covariance[r * width + c]! * sigmaAt(direction, dims, r, c);
    }
  }
  return Math.sqrt(sum);
}

function sigmaAt(direction: Direction, dims: number, r: number, c: number): number {
  let sum = 0;
  for (let j = 0; j <= Math.min(r, c); j++) {
    sum += direction.root[r * dims + j]! * direction.root[c * dims + j]!;
  }
  return sum;
}

// Where the home sits for person i, in units of how much homes differ: negative is below average.
export function standing(taste: Taste, look: Look, i: number): number {
  const { draws, width, columns } = taste;
  const { dims } = taste.space;
  const row = i * width;
  let sum = 0;
  if (look.z) for (let k = 0; k < dims; k++) sum += draws[row + k]! * look.z[k]!;
  if (look.words) {
    for (let c = 0; c < columns.length; c++) {
      sum += draws[row + dims + c]! * look.words[columns[c]!.column]!;
    }
  }
  return sum;
}

// The share of reference homes this person would like less, averaged over what the photos leave open.
export const likedShare = (standingOf: number, spread: number): number =>
  normalCdf(standingOf / Math.sqrt(1 + spread * spread));

// The average of likedShare over the particles, without visiting them.
export function averageLikedShare(taste: Taste, look: Look): number {
  const { direction, columns, meanScale } = taste;
  const { dims } = taste.space;
  if (!(meanScale > 0)) return 0.5;
  let mean = 0;
  let variance = 0;
  if (look.z) {
    for (let j = 0; j < dims; j++) {
      mean += direction.mean[j]! * look.z[j]!;
      let along = 0;
      for (let k = j; k < dims; k++) along += direction.root[k * dims + j]! * look.z[k]!;
      variance += along * along;
    }
  }
  if (look.words) for (const { column, pull } of columns) mean += pull * look.words[column]!;
  const scale = meanScale * meanScale * (1 + look.spread * look.spread) + variance;
  return normalCdf(mean / Math.sqrt(scale));
}

type Hint = Readonly<Record<string, number>>;
// Weak readings of a word, in standard deviations, used only where no photo of the inside was read.
const NEWER_BUILDING: Hint = { modern: 1, dated: -1 };
const RENOVATED: Hint = { modern: 0.5, dated: -0.5 };
const DESIGNER: Hint = { modern: 0.5, character: 0.5 };

// Photos decide. Without any, a newer building is probably modern, an older one stays in the
// middle with a wide spread, and it is never marked down as if we had seen it.
export function lookReader(catalog: Catalog, space: TasteSpace): (room: number) => Look {
  const { houses, rooms, roomHouse } = catalog;
  const renovated = factReader(catalog, "renovated");
  const designer = factReader(catalog, "designer");
  const hinted = new Map<number, Look>();
  const ofHouses = new Map<number, Look>();
  const usable = (style: Float32Array | null): boolean => style?.length === space.dims;
  const photographed = (
    info: { style: Float32Array | null; words: Float32Array | null },
    photos: number,
  ): Look => ({
    z: info.style,
    words: info.words?.length === space.words.length ? info.words : null,
    spread: PHOTO_SPREAD / Math.sqrt(photos),
  });
  return (room) => {
    const house = roomHouse[room]!;
    const ofRoom = rooms.numbers.stylePhotos[room]!;
    if (ofRoom > 0 && usable(rooms.info[room]!.style)) {
      return photographed(rooms.info[room]!, ofRoom);
    }
    const ofHouse = houses.numbers.stylePhotos[house]!;
    if (ofHouse > 0 && usable(houses.info[house]!.style)) {
      // A flat's building photos usually show another flat in it, so they count half.
      const isShareHouse = houses.numbers.kind[house] === SHARE_HOUSE;
      let look = ofHouses.get(house);
      if (!look) {
        look = photographed(houses.info[house]!, isShareHouse ? ofHouse : ofHouse / 2);
        ofHouses.set(house, look);
      }
      return look;
    }
    const hints =
      Number(houses.numbers.yearBuilt[house]! >= PROBABLY_MODERN_YEAR) +
      2 * Number(renovated(house, room) === YES) +
      4 * Number(designer(house, room) === YES);
    let look = hinted.get(hints);
    if (!look) {
      look = hintedLook(space, hints);
      hinted.set(hints, look);
    }
    return look;
  };
}

function hintedLook(space: TasteSpace, hints: number): Look {
  if (hints === 0) return { z: null, words: null, spread: NO_PHOTO_SPREAD };
  const used = [NEWER_BUILDING, RENOVATED, DESIGNER].filter((_, bit) => (hints >> bit) & 1);
  const strongest = (word: string): number =>
    used.reduce((best, hint) => {
      const value = hint[word] ?? 0;
      return Math.abs(value) > Math.abs(best) ? value : best;
    }, 0);
  return { z: null, words: space.words.map(strongest), spread: HINTED_SPREAD };
}

export function hasInsidePhoto(catalog: Catalog, room: number): boolean {
  const { houses, rooms, roomHouse } = catalog;
  return (
    rooms.numbers.stylePhotos[room]! > 0 || houses.numbers.stylePhotos[roomHouse[room]!]! > 0
  );
}

const TAPS_TO_LEARN = 3;

export function tasteView(taste: Taste | null, log: readonly LoggedEvidence[]): TasteView {
  const stated = statedWords(log);
  const picks = log.filter((item) => item.type === "pick_style");
  const photos = picks.reduce((sum, pick) => sum + pick.chosen.length + pick.rejected.length, 0);
  return {
    stated,
    // Words close to the learned direction. Nothing teaches a direction until photo taps count.
    leaning: [],
    photos,
    learning: taste !== null && stated.length === 0 && picks.length < TAPS_TO_LEARN,
  };
}

// A style word taught by marked homes instead of described in words.
export interface TaughtWord {
  direction: number[];
  mean: number;
  sd: number;
}

const RIDGE_SHARE = 0.5;

export const taughtScore = (word: TaughtWord, style: readonly number[]): number =>
  (style.reduce((sum, value, k) => sum + value * word.direction[k]!, 0) - word.mean) / word.sd;

// One ridge fit on the style numbers. The penalty grows with the marks and with how much the
// numbers vary, so it means the same for any space. `mean` and `sd` standardise over the examples.
export function teachWord(
  examples: readonly (readonly number[])[],
  labels: readonly boolean[],
): TaughtWord {
  const dims = examples[0]?.length ?? 0;
  const count = examples.length;
  const centre = columnMeans(examples, dims);
  const rows = examples.map((row) => row.map((value, k) => value - centre[k]!));
  const share = labels.filter(Boolean).length / Math.max(1, count);
  const gram = Array.from({ length: dims }, (_, r) =>
    Array.from({ length: dims }, (_, c) => rows.reduce((sum, row) => sum + row[r]! * row[c]!, 0)),
  );
  const target = Array.from({ length: dims }, (_, k) =>
    rows.reduce((sum, row, i) => sum + row[k]! * (Number(labels[i]) - share), 0),
  );
  const trace = gram.reduce((sum, row, k) => sum + row[k]!, 0);
  const penalty = (RIDGE_SHARE * trace) / Math.max(1, dims) || 1;
  gram.forEach((row, k) => (row[k] = row[k]! + penalty));
  const direction = solved(gram, target);
  const scores = examples.map((row) => row.reduce((sum, x, k) => sum + x * direction[k]!, 0));
  const mean = scores.reduce((sum, score) => sum + score, 0) / Math.max(1, count);
  const variance =
    scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / Math.max(1, count);
  return { direction, mean, sd: Math.sqrt(variance) || 1 };
}

const columnMeans = (rows: readonly (readonly number[])[], dims: number): number[] =>
  Array.from(
    { length: dims },
    (_, k) => rows.reduce((sum, row) => sum + row[k]!, 0) / Math.max(1, rows.length),
  );

// Cholesky: the matrix is a Gram matrix plus a positive penalty, so it is positive definite.
function solved(matrix: readonly (readonly number[])[], target: readonly number[]): number[] {
  const n = target.length;
  const lower = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= r; c++) {
      let sum = matrix[r]![c]!;
      for (let k = 0; k < c; k++) sum -= lower[r]![k]! * lower[c]![k]!;
      lower[r]![c] = r === c ? Math.sqrt(sum) : sum / lower[c]![c]!;
    }
  }
  const half = new Array<number>(n).fill(0);
  for (let r = 0; r < n; r++) {
    let sum = target[r]!;
    for (let k = 0; k < r; k++) sum -= lower[r]![k]! * half[k]!;
    half[r] = sum / lower[r]![r]!;
  }
  const out = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = half[r]!;
    for (let k = r + 1; k < n; k++) sum -= lower[k]![r]! * out[k]!;
    out[r] = sum / lower[r]![r]!;
  }
  return out;
}

// How often a taught word puts a marked home above an unmarked one. Every pair is judged by a fit
// that saw neither home. Null without at least two of each.
export function taughtWordAccuracy(
  examples: readonly (readonly number[])[],
  labels: readonly boolean[],
): number | null {
  const marked = labels.flatMap((label, i) => (label ? [i] : []));
  const plain = labels.flatMap((label, i) => (label ? [] : [i]));
  if (marked.length < 2 || plain.length < 2) return null;
  let right = 0;
  for (const m of marked) {
    for (const p of plain) {
      const unseen = (_: unknown, i: number): boolean => i !== m && i !== p;
      const word = teachWord(examples.filter(unseen), labels.filter(unseen));
      const gap = taughtScore(word, examples[m]!) - taughtScore(word, examples[p]!);
      if (gap > 0) right += 1;
      else if (gap === 0) right += 0.5;
    }
  }
  return right / (marked.length * plain.length);
}
