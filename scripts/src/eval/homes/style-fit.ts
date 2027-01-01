// Style numbers from the photo numbers in the database, and Matchi's own learner under other
// settings than the ones it ships with.
import type { LoggedEvidence, StyleRef, TasteSpace } from "@tokyo/shared";
import type { Pool } from "pg";

import {
  learnDirection,
  type StatedWord,
} from "../../../../shared/dist/engine/homes/taste-learn.js";
import { createRandom } from "../../homes/sample/random.js";
import { quantile } from "../../lib/stats.js";
import { repoPath } from "../repo.js";
import { dot, mainDirections } from "./users.js";

export const MOST_DIMS = 24;
const RESAMPLES = 1000;

interface SeenPhoto {
  type: string;
  embedding: Float32Array;
}
interface StyleSpace {
  id: string;
  directions: Float32Array[];
  roomMeans: Record<string, Float32Array>;
  words: string[];
  wordVectors: Float32Array[];
}
interface WorkerModules {
  loadStyleSpace(pool: Pool): Promise<StyleSpace | null>;
  centred(space: StyleSpace, photo: SeenPhoto): Float32Array;
  contrastOf(word: unknown): Promise<Float32Array>;
  floatsFrom(bytes: Buffer): Float32Array;
  STYLE_WORDS: Record<string, { checked: boolean }>;
  EMBEDDING_MODEL: string;
}

// Scripts must not depend on the worker; a static import would leave this package's rootDir.
export async function workerModules(): Promise<WorkerModules> {
  const files = ["embed", "words", "style-space"];
  const parts: object[] = await Promise.all(
    files.map(
      (file) =>
        import(/* @vite-ignore */ repoPath(`worker/src/understand/${file}.ts`)) as Promise<object>,
    ),
  );
  return Object.assign({}, ...parts) as WorkerModules;
}

export interface StyleNumbers {
  words: string[];
  // The first K of these are the K directions in which room photos differ most.
  directions: Float32Array[];
  // How much photos differ along each of them.
  variances: number[];
  wordVectors: Float32Array[];
  // A photo's 768 numbers without the average for its kind of room.
  centred(photo: { type: string; numbers: string }): Float32Array;
  reference: Float32Array[];
}

const REFERENCE_SQL = `
  SELECT p.room_type AS type, translate(encode(p.embedding, 'base64'), E'\\n', '') AS numbers
  FROM public.house_photos p JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE p.style IS NOT NULL AND s.kind <> 'sample' AND p.embedding_model = $1
  ORDER BY p.photo_id`;

export async function loadStyleNumbers(pool: Pool): Promise<StyleNumbers | null> {
  const worker = await workerModules();
  const space = await worker.loadStyleSpace(pool);
  if (!space) return null;
  const { rows } = await pool.query<{ type: string; numbers: string }>(REFERENCE_SQL, [
    worker.EMBEDDING_MODEL,
  ]);
  const centred: StyleNumbers["centred"] = ({ type, numbers }) =>
    worker.centred(space, {
      type,
      embedding: worker.floatsFrom(Buffer.from(numbers, "base64")),
    });
  const reference = rows.map(centred);
  const directions = mainDirections(createRandom(12), reference, MOST_DIMS, 60);
  return {
    words: space.words,
    directions,
    variances: directions.map(
      (d) => reference.reduce((sum, photo) => sum + dot(photo, d) ** 2, 0) / reference.length,
    ),
    wordVectors: space.wordVectors,
    centred,
    reference,
  };
}

// ---- The learner

export interface Settings {
  dims: number;
  // How strongly a stated word pulls (g).
  pull: number;
  // The prior spread of a taste once a word is stated: τ² = spread / dims.
  spread: number;
}

export interface Constants {
  dims: number;
  pull: number;
  spread: number;
  leash: number;
}
// What shared/src/engine/homes/taste-learn.ts and the worker use today.
export const SHIPPED: Constants = { dims: 12, pull: 1.5, spread: 4, leash: 0.25 };

// Each photo along every direction and word. Worked out once, as every fit needs them again.
const measured = new WeakMap<Float32Array, { along: number[]; words: number[] }>();

function measure(numbers: StyleNumbers, photo: Float32Array): { along: number[]; words: number[] } {
  let known = measured.get(photo);
  if (!known) {
    known = {
      along: numbers.directions.map((direction) => dot(photo, direction)),
      words: numbers.wordVectors.map((word) => dot(photo, word)),
    };
    measured.set(photo, known);
  }
  return known;
}

export interface Tap {
  chosen: Float32Array;
  other: Float32Array;
}

// Which of two photos someone with these words and taps would choose: above 0 for the first.
export function learnTaste(
  numbers: StyleNumbers,
  stated: readonly StatedWord[],
  taps: readonly Tap[],
  { dims, pull, spread }: Settings,
): (first: Float32Array, second: Float32Array) => number {
  // Matchi's own learner has its constants built in. A wider prior is the same as larger numbers.
  const leash = stated.length > 0 ? SHIPPED.leash : 1;
  const variance = numbers.variances.slice(0, dims).reduce((sum, value) => sum + value, 0) / dims;
  const scale = Math.sqrt(spread / (SHIPPED.spread * leash) / variance);
  const wordScale = pull / SHIPPED.pull;
  const refOf = (photo: Float32Array): StyleRef => {
    const { along, words } = measure(numbers, photo);
    return {
      photo: "photo",
      z: along.slice(0, dims).map((value) => scale * value),
      words: words.map((value) => wordScale * value),
    };
  };
  const space: TasteSpace = { spaceId: "eval", dims, words: numbers.words, covariance: [] };
  const base = { strength: "normal", source: "tap" } as const;
  const log: LoggedEvidence[] = [
    ...stated.map(({ word, sign }, i): LoggedEvidence => ({
      ...base,
      id: `a${String(i)}`,
      type: "style_word",
      space: "eval",
      word,
      sign,
    })),
    ...taps.map((tap, i): LoggedEvidence => ({
      ...base,
      id: `b${String(i)}`,
      type: "pick_style",
      space: "eval",
      chosen: [refOf(tap.chosen)],
      rejected: [refOf(tap.other)],
    })),
  ];
  const { mean } = learnDirection(space, log);
  const standing = (photo: Float32Array): number => {
    const { along, words } = measure(numbers, photo);
    let sum = 0;
    mean.forEach((value, k) => (sum += value * scale * along[k]!));
    for (const { word, sign } of stated) sum += sign * pull * words[numbers.words.indexOf(word)]!;
    return sum;
  };
  return (first, second) => standing(first) - standing(second);
}

// ---- How sure we are

export interface JudgedPair {
  homes: readonly [string, string];
  value: number;
}

// Homes are drawn again, not pairs, because one odd home sits in many pairs. 90% interval.
export function likelyRange(pairs: readonly JudgedPair[]): { low: number; high: number } {
  const random = createRandom(60);
  const homes = [...new Set(pairs.flatMap((pair) => pair.homes))];
  const at = new Map(homes.map((home, i) => [home, i]));
  const places = pairs.map(({ homes: [a, b] }) => [at.get(a)!, at.get(b)!] as const);
  const means: number[] = [];
  for (let n = 0; n < RESAMPLES; n++) {
    const times = new Uint16Array(homes.length);
    for (let i = 0; i < homes.length; i++) times[random.int(homes.length)]!++;
    let sum = 0;
    let all = 0;
    pairs.forEach(({ value }, i) => {
      const weight = times[places[i]![0]]! * times[places[i]![1]]!;
      sum += weight * value;
      all += weight;
    });
    if (all > 0) means.push(sum / all);
  }
  return { low: quantile(means, 0.05), high: quantile(means, 0.95) };
}
