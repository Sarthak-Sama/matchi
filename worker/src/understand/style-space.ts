// The twelve directions in which room photos differ most, and the style words measured beside them.
import { createHash } from "node:crypto";

import { createRng, type TasteSpace } from "@tokyo/shared";
import type { Pool, PoolClient } from "pg";

import { bytesOf, dot, EMBEDDING_DIMS, EMBEDDING_MODEL, floatsFrom, meanOf } from "./embed.js";
import { standardDeviation, standardised } from "./words.js";

export const STYLE_DIMS = 12;
const ROUNDS = 150;
const SEED = 12;
// Fewer photos of a kind than this say little about its average.
const MIN_FOR_OWN_MEAN = 5;
const ANY = "any";
const SPACE_LOCK = 530_110;

export interface SeenPhoto {
  type: string;
  embedding: Float32Array;
}
export interface SeenHome {
  shareHouse: boolean;
  photos: readonly SeenPhoto[];
}

export interface StyleSpace {
  id: string;
  // One row of 768 numbers for each direction, already divided by the shared factor.
  directions: Float32Array[];
  roomMeans: Record<string, Float32Array>;
  words: string[];
  wordVectors: Float32Array[];
  // Row-major, over (style numbers, word scores).
  covariance: number[];
}

const SHARE_HOUSE_WEIGHTS: Readonly<Record<string, number>> = {
  lounge: 0.5,
  kitchen: 0.25,
  room: 0.25,
};
const FLAT_WEIGHTS: Readonly<Record<string, number>> = { room: 0.6, kitchen: 0.4 };

export function centred(space: Pick<StyleSpace, "roomMeans">, photo: SeenPhoto): Float32Array {
  const mean = space.roomMeans[photo.type] ?? space.roomMeans[ANY]!;
  return photo.embedding.map((value, i) => value - mean[i]!);
}

// The weighted average of a home's photos, reweighted over the kinds it has. Every style number and
// word score is linear in this.
export function homeVector(
  space: Pick<StyleSpace, "roomMeans">,
  home: SeenHome,
): Float32Array | null {
  const weights = home.shareHouse ? SHARE_HOUSE_WEIGHTS : FLAT_WEIGHTS;
  const sum = new Float32Array(EMBEDDING_DIMS);
  let total = 0;
  for (const [type, weight] of Object.entries(weights)) {
    const photos = home.photos.filter((photo) => photo.type === type);
    if (photos.length === 0) continue;
    const average = meanOf(photos.map((photo) => centred(space, photo)));
    for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + weight * average[i]!;
    total += weight;
  }
  return total > 0 ? sum.map((value) => value / total) : null;
}

export const styleOf = (space: Pick<StyleSpace, "directions">, vector: Float32Array): number[] =>
  space.directions.map((direction) => dot(direction, vector));
export const wordScoresOf = (
  space: Pick<StyleSpace, "wordVectors">,
  vector: Float32Array,
): number[] => space.wordVectors.map((word) => dot(word, vector));

function orthonormal(rows: Float64Array[]): void {
  rows.forEach((row, r) => {
    for (const other of rows.slice(0, r)) {
      const along = dot(row, other);
      for (let i = 0; i < row.length; i++) row[i] = row[i]! - along * other[i]!;
    }
    const length = Math.sqrt(dot(row, row));
    if (!(length > 1e-9)) throw new Error("Too few different photos for a style space");
    for (let i = 0; i < row.length; i++) row[i] = row[i]! / length;
  });
}

// Repeated multiplication by the photos' own spread settles on the directions they differ in most.
function mainDirections(photos: readonly Float32Array[]): Float64Array[] {
  const rng = createRng(SEED);
  let rows = Array.from({ length: STYLE_DIMS }, () =>
    Float64Array.from({ length: EMBEDDING_DIMS }, () => rng.normal()),
  );
  orthonormal(rows);
  for (let round = 0; round < ROUNDS; round++) {
    const next = rows.map(() => new Float64Array(EMBEDDING_DIMS));
    for (const photo of photos) {
      rows.forEach((row, r) => {
        const along = dot(row, photo);
        const into = next[r]!;
        for (let i = 0; i < into.length; i++) into[i] = into[i]! + along * photo[i]!;
      });
    }
    orthonormal(next);
    rows = next;
  }
  return rows;
}

function roomMeansOf(photos: readonly SeenPhoto[]): Record<string, Float32Array> {
  const means: Record<string, Float32Array> = {
    [ANY]: meanOf(photos.map((photo) => photo.embedding)),
  };
  for (const type of new Set(photos.map((photo) => photo.type))) {
    const same = photos.filter((photo) => photo.type === type);
    if (same.length >= MIN_FOR_OWN_MEAN) means[type] = meanOf(same.map((photo) => photo.embedding));
  }
  return means;
}

function covarianceOf(rows: readonly number[][]): number[] {
  const side = rows[0]!.length;
  const mean = Array.from(
    { length: side },
    (_, i) => rows.reduce((sum, row) => sum + row[i]!, 0) / rows.length,
  );
  return Array.from({ length: side * side }, (_, at) => {
    const [r, c] = [Math.floor(at / side), at % side];
    return (
      rows.reduce((sum, row) => sum + (row[r]! - mean[r]!) * (row[c]! - mean[c]!), 0) / rows.length
    );
  });
}

type Unnamed = Omit<StyleSpace, "id">;

function named(space: Unnamed): StyleSpace {
  const hash = createHash("sha256").update(EMBEDDING_MODEL).update(space.words.join("\n"));
  for (const row of [...space.directions, ...space.wordVectors]) hash.update(bytesOf(row));
  return { ...space, id: `style-${hash.digest("hex").slice(0, 12)}` };
}

// `described` are directions from phrases, still to be scaled. `taught` are finished word vectors.
export function buildStyleSpace(
  homes: readonly SeenHome[],
  described: ReadonlyMap<string, Float32Array>,
  taught: ReadonlyMap<string, Float32Array>,
): StyleSpace {
  const photos = homes.flatMap((home) => home.photos);
  const roomMeans = roomMeansOf(photos);
  const spread = photos.map((photo) => centred({ roomMeans }, photo));
  const main = mainDirections(spread);
  // One shared factor: scaling each direction by itself would make noise count as much as style.
  const variance = main.reduce(
    (sum, row) => sum + standardDeviation(spread.map((photo) => dot(row, photo))) ** 2,
    0,
  );
  const factor = Math.sqrt(variance / STYLE_DIMS);
  const wordMap = new Map([
    ...[...described].map(([word, direction]) => [word, standardised(direction, spread)] as const),
    ...taught,
  ]);
  const words = [...wordMap.keys()];
  const space = {
    directions: main.map((row) => Float32Array.from(row, (value) => value / factor)),
    roomMeans,
    words,
    wordVectors: words.map((word) => wordMap.get(word)!),
  };
  const rows = homes.flatMap((home) => {
    const vector = homeVector(space, home);
    return vector ? [[...styleOf(space, vector), ...wordScoresOf(space, vector)]] : [];
  });
  return named({ ...space, covariance: covarianceOf(rows) });
}

// Adds a word taught on the style numbers, or takes it out when `taught` is null.
export function withTaughtWord(
  space: StyleSpace,
  word: string,
  taught: readonly number[] | null,
): StyleSpace {
  const side = STYLE_DIMS + space.words.length;
  const at = (r: number, c: number): number => space.covariance[r * side + c]!;
  const kept = Array.from({ length: side }, (_, i) => i).filter(
    (i) => space.words[i - STYLE_DIMS] !== word,
  );
  const keptWords = kept.slice(STYLE_DIMS).map((i) => i - STYLE_DIMS);
  const rest: Unnamed = {
    ...space,
    words: keptWords.map((i) => space.words[i]!),
    wordVectors: keptWords.map((i) => space.wordVectors[i]!),
    covariance: kept.flatMap((r) => kept.map((c) => at(r, c))),
  };
  if (!taught) return named(rest);
  const cross = (i: number): number => taught.reduce((sum, value, k) => sum + value * at(k, i), 0);
  const own = taught.reduce((sum, value, k) => sum + value * cross(k), 0);
  if (!(own > 0)) throw new Error("The marks taught nothing");
  // Homes should differ on it as much as they do on the other words.
  const usual =
    keptWords.length > 0
      ? keptWords.reduce((sum, i) => sum + at(STYLE_DIMS + i, STYLE_DIMS + i), 0) / keptWords.length
      : 1;
  const scale = Math.sqrt(usual / own);
  const vector = Float32Array.from({ length: EMBEDDING_DIMS }, (_, i) =>
    taught.reduce((sum, value, k) => sum + scale * value * space.directions[k]![i]!, 0),
  );
  return named({
    ...rest,
    words: [...rest.words, word],
    wordVectors: [...rest.wordVectors, vector],
    covariance: [
      ...kept.flatMap((r) => [...kept.map((c) => at(r, c)), scale * cross(r)]),
      ...kept.map((c) => scale * cross(c)),
      usual,
    ],
  });
}

// Postgres orders the keys of a jsonb object its own way, and word scores are stored in that order.
async function inStoredOrder(db: Pool, space: StyleSpace): Promise<StyleSpace> {
  const { rows } = await db.query("SELECT $1::jsonb AS words", [
    JSON.stringify(Object.fromEntries(space.words.map((word) => [word, 0]))),
  ]);
  const order = Object.keys((rows[0] as { words: Record<string, number> }).words).map((word) =>
    space.words.indexOf(word),
  );
  const side = STYLE_DIMS + space.words.length;
  const from = [...space.directions.keys(), ...order.map((i) => STYLE_DIMS + i)];
  return {
    ...space,
    words: order.map((i) => space.words[i]!),
    wordVectors: order.map((i) => space.wordVectors[i]!),
    covariance: from.flatMap((r) => from.map((c) => space.covariance[r * side + c]!)),
  };
}

async function makeActive(client: PoolClient, space: StyleSpace): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [SPACE_LOCK]);
  await client.query("UPDATE public.taste_spaces SET active = false WHERE active");
  const roomMeans = Object.entries(space.roomMeans).map(([type, mean]) => [type, [...mean]]);
  const words = space.words.map((word, i) => [word, [...space.wordVectors[i]!]]);
  await client.query(
    `INSERT INTO public.taste_spaces
       (space_id, embedding_model, dims, projection, room_means, house_cov, words, grid, active)
     VALUES ($1, $2, $3, $4, $5, $6::real[], $7, '{}', true)
     ON CONFLICT (space_id) DO UPDATE SET room_means = excluded.room_means,
       house_cov = excluded.house_cov, active = true`,
    [
      space.id,
      EMBEDDING_MODEL,
      STYLE_DIMS,
      Buffer.concat(space.directions.map(bytesOf)),
      JSON.stringify(Object.fromEntries(roomMeans)),
      space.covariance,
      JSON.stringify(Object.fromEntries(words)),
    ],
  );
}

export async function saveStyleSpace(pool: Pool, unordered: StyleSpace): Promise<StyleSpace> {
  const space = await inStoredOrder(pool, unordered);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await makeActive(client, space);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return space;
}

export async function loadStyleSpace(db: Pool): Promise<StyleSpace | null> {
  const { rows } = await db.query(
    `SELECT space_id, projection, room_means, house_cov, words FROM public.taste_spaces
     WHERE active AND embedding_model = $1 AND dims = $2`,
    [EMBEDDING_MODEL, STYLE_DIMS],
  );
  const row = rows[0] as
    | {
        space_id: string;
        projection: Buffer;
        room_means: Record<string, number[]>;
        house_cov: number[];
        words: Record<string, number[]>;
      }
    | undefined;
  if (!row) return null;
  const projection = floatsFrom(row.projection);
  return {
    id: row.space_id,
    directions: Array.from({ length: STYLE_DIMS }, (_, k) =>
      projection.slice(k * EMBEDDING_DIMS, (k + 1) * EMBEDDING_DIMS),
    ),
    roomMeans: Object.fromEntries(
      Object.entries(row.room_means).map(([type, mean]) => [type, Float32Array.from(mean)]),
    ),
    words: Object.keys(row.words),
    wordVectors: Object.values(row.words).map((vector) => Float32Array.from(vector)),
    covariance: row.house_cov,
  };
}

// What the ranking engine takes.
export const tasteSpaceOf = (space: StyleSpace): TasteSpace => ({
  spaceId: space.id,
  dims: STYLE_DIMS,
  words: space.words,
  covariance: space.covariance,
});
