// How well kept a home looks, 0 to 1, from the photo numbers already stored. Free, on this computer.
// Only photos of the inside count. A home without one keeps no number: ranking then goes by the
// building's year, or by "unknown" with a wide spread, never by "bad".
import { createHash } from "node:crypto";

import { inTransaction } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { bytesOf, dot, EMBEDDING_MODEL, floatsFrom } from "./embed.js";
import { isInside } from "./photo-filter.js";
import { CONDITION, contrastOf } from "./words.js";

export const CONDITION_LABELS = ["worn", "fine", "fresh"] as const;
export type ConditionLabel = (typeof CONDITION_LABELS)[number];
// On the scale ranking gives to a building's year, where a new one is 0.66 and an old one 0.34.
const WORTH: Readonly<Record<ConditionLabel, number>> = { worn: 0.35, fine: 0.5, fresh: 0.65 };
const MIDDLE = WORTH.fine;

export interface ConditionPhoto {
  type: string;
  embedding: Float32Array;
}
export interface LabelledPhoto extends ConditionPhoto {
  label: ConditionLabel;
}

export interface ConditionModel {
  id: string;
  weights: Float32Array;
  // Added for each kind of room, so a bath is compared with baths.
  offsets: Readonly<Record<string, number>>;
  // How far one home's number may be from what a person would say.
  sd: number;
}

// The start: likeness to "a clean, well-kept room" over "a worn, shabby room". Nobody has shown that
// it works, so it may move a home only a little.
const START_STEP = 0.075;
const START_SD = 0.3;
// Its average and spread over the 745 photos stored on Dec 28, 2026.
const START_USUAL: Readonly<Record<string, number>> = {
  room: 0.0419,
  lounge: 0.0419,
  kitchen: 0.0456,
  bath: 0.044,
};
const START_SPREAD = 0.0115;

export async function startModel(): Promise<ConditionModel> {
  const direction = await contrastOf(CONDITION);
  const scale = START_STEP / START_SPREAD;
  return {
    id: "start",
    weights: direction.map((value) => value * scale),
    offsets: Object.fromEntries(
      Object.entries(START_USUAL).map(([type, usual]) => [type, MIDDLE - usual * scale]),
    ),
    sd: START_SD,
  };
}

const LOWEST = 0.2;
const HIGHEST = 0.8;
const unbounded = ({ weights, offsets }: ConditionModel, photo: ConditionPhoto): number =>
  (offsets[photo.type] ?? offsets["room"]!) + dot(weights, photo.embedding);
export const photoCondition = (model: ConditionModel, photo: ConditionPhoto): number =>
  Math.min(HIGHEST, Math.max(LOWEST, unbounded(model, photo)));

// ---- Learning from marks

// Solves A x = b for a symmetric positive A, and gives the inverse's diagonal beside it.
function solve(a: readonly (readonly number[])[], b: readonly number[]) {
  const n = b.length;
  const rows = a.map((row, i) => [...row, b[i]!, ...row.map((_, k) => Number(k === i))]);
  for (let i = 0; i < n; i++) {
    const pivot = rows[i]!;
    const by = pivot[i]!;
    for (let k = 0; k < pivot.length; k++) pivot[k]! /= by;
    for (const row of rows) {
      if (row === pivot || row[i] === 0) continue;
      const times = row[i]!;
      for (let k = i; k < row.length; k++) row[k]! -= times * pivot[k]!;
    }
  }
  return { x: rows.map((row) => row[n]!), diagonal: rows.map((row, i) => row[n + 1 + i]!) };
}

// How strongly the start is held against the marks. The best is picked by leaving each mark out.
const HOLDS = [0.3, 1, 3, 10, 30] as const;

/**
 * The start, moved as far as the marks bear out. The photos should each be of another home.
 * `usual` is the average photo of each kind of room.
 */
export function teachCondition(
  start: ConditionModel,
  marks: readonly LabelledPhoto[],
  usual: Readonly<Record<string, Float32Array>>,
): ConditionModel {
  const photos = marks.map(({ type, embedding }) =>
    embedding.map((value, i) => value - (usual[type]?.[i] ?? 0)),
  );
  const missing = marks.map((mark) => WORTH[mark.label] - unbounded(start, mark));
  const shift = missing.reduce((sum, value) => sum + value, 0) / marks.length;
  const left = missing.map((value) => value - shift);
  const alike = photos.map((a) => photos.map((b) => dot(a, b)));
  const tries = HOLDS.map((hold) => {
    const held = alike.map((row, i) => row.map((value, k) => value + (i === k ? hold : 0)));
    const { x, diagonal } = solve(held, left);
    const missed = x.reduce((sum, value, i) => sum + (value / diagonal[i]!) ** 2, 0);
    return { x, sd: Math.sqrt(missed / marks.length) };
  });
  const best = tries.reduce((a, b) => (b.sd < a.sd ? b : a));
  const learned = new Float32Array(photos[0]!.length);
  photos.forEach((photo, i) => {
    for (let k = 0; k < learned.length; k++) learned[k]! += best.x[i]! * photo[k]!;
  });
  const weights = start.weights.map((value, k) => value + learned[k]!);
  const offsets = Object.fromEntries(
    Object.entries(start.offsets).map(([type, offset]) => [
      type,
      offset + shift - dot(learned, usual[type] ?? new Float32Array(learned.length)),
    ]),
  );
  const id = createHash("sha256").update(bytesOf(weights)).digest("hex").slice(0, 12);
  return { id: `condition-${id}`, weights, offsets, sd: best.sd };
}

export async function useConditionModel(
  db: Pool,
  model: ConditionModel,
  marks: number,
): Promise<void> {
  await inTransaction(db, async (client) => {
    await client.query("UPDATE public.condition_models SET active = false WHERE active");
    await client.query(
      `INSERT INTO public.condition_models
         (model_id, embedding_model, weights, offsets, sd, marks, active)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       ON CONFLICT (model_id) DO UPDATE SET offsets = excluded.offsets, sd = excluded.sd,
         marks = excluded.marks, active = true`,
      [
        model.id,
        EMBEDDING_MODEL,
        bytesOf(model.weights),
        JSON.stringify(model.offsets),
        model.sd,
        marks,
      ],
    );
  });
}

export async function activeModel(db: Pool): Promise<ConditionModel> {
  const { rows } = await db.query<Omit<ConditionModel, "weights"> & { weights: Buffer }>(
    `SELECT model_id AS id, weights, offsets, sd FROM public.condition_models
     WHERE active AND embedding_model = $1`,
    [EMBEDDING_MODEL],
  );
  const row = rows[0];
  return row ? { ...row, weights: floatsFrom(row.weights) } : startModel();
}

// ---- Homes

interface Building {
  yearBuilt: number | null;
  yearRenovated: number | null;
}
interface Belief {
  mean: number;
  sd: number;
}

// The same line ranking draws from a year (engine/homes/units.ts), so that reading a home's photos
// does not move it by itself. The spreads are wider: they are guesses about what a person would see.
const NEW = 0.66;
const A_YEAR = 0.0075;
const OLDEST = 0.34;
const AS_OLD_WHEN_RENOVATED = 5;
const AGE_SD = 0.15;
const NO_AGE: Belief = { mean: MIDDLE, sd: 0.2 };

export function conditionFromAge({ yearBuilt, yearRenovated }: Building): Belief {
  const thisYear = new Date().getFullYear();
  const ages = [
    yearBuilt === null ? null : thisYear - yearBuilt,
    yearRenovated === null ? null : thisYear - yearRenovated + AS_OLD_WHEN_RENOVATED,
  ].filter((age) => age !== null);
  if (ages.length === 0) return NO_AGE;
  return { mean: Math.max(OLDEST, NEW - A_YEAR * Math.max(0, Math.min(...ages))), sd: AGE_SD };
}

/** Null without a photo of the inside. More photos do not narrow it: they share the model's faults. */
export function homeCondition(
  model: ConditionModel,
  photos: readonly ConditionPhoto[],
  building: Building,
): Belief | null {
  const inside = photos.filter((photo) => isInside(photo.type));
  if (inside.length === 0) return null;
  const seen = inside.reduce((sum, p) => sum + photoCondition(model, p), 0) / inside.length;
  const age = conditionFromAge(building);
  const [ofAge, ofPhotos] = [1 / age.sd ** 2, 1 / model.sd ** 2];
  return {
    mean: (age.mean * ofAge + seen * ofPhotos) / (ofAge + ofPhotos),
    sd: Math.sqrt(1 / (ofAge + ofPhotos)),
  };
}

// A flat has photos of its own. A share house is read as one home.
const HOMES_SQL = `
  WITH homes AS (
    SELECT DISTINCT h.house_id, CASE WHEN r.room_type = 'unit' THEN r.room_id END AS room_id,
      h.year_built, h.year_renovated
    FROM public.rooms r JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE CASE WHEN $1::bigint[] IS NULL THEN s.kind <> 'sample'
      ELSE r.room_id = ANY($1::bigint[]) END)
  SELECT x.house_id::text AS "houseId", x.room_id::text AS "roomId", x.year_built AS "yearBuilt",
    x.year_renovated AS "yearRenovated", p.photos
  FROM homes x CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(jsonb_build_object('type', p.room_type, 'numbers',
      translate(encode(p.embedding, 'base64'), E'\\n', '')) ORDER BY p.photo_id), '[]') AS photos
    FROM public.house_photos p
    WHERE p.house_id = x.house_id AND p.room_id IS NOT DISTINCT FROM x.room_id
      AND p.embedding IS NOT NULL AND p.embedding_model = $2) p
  WHERE p.photos <> '[]'`;

interface HomeRow extends Building {
  houseId: string;
  roomId: string | null;
  photos: { type: string; numbers: string }[];
}

const saveSql = (table: "houses" | "rooms", id: "house_id" | "room_id"): string => `
  UPDATE public.${table} t SET condition = x.mean, condition_sd = x.sd, updated_at = now()
  FROM unnest($1::bigint[], $2::real[], $3::real[]) AS x (id, mean, sd)
  WHERE t.${id} = x.id AND (t.condition, t.condition_sd) IS DISTINCT FROM (x.mean, x.sd)`;

/** Works out the condition of these rooms' homes, or of every home when null. Opens nothing. */
export async function rateCondition(db: Pool, roomIds: readonly string[] | null): Promise<void> {
  const { rows } = await db.query<HomeRow>(HOMES_SQL, [roomIds, EMBEDDING_MODEL]);
  if (rows.length === 0) return;
  const model = await activeModel(db);
  const rated = rows.flatMap((home) => {
    const photos = home.photos.map(({ type, numbers }) => ({
      type,
      embedding: floatsFrom(Buffer.from(numbers, "base64")),
    }));
    const belief = homeCondition(model, photos, home);
    return belief ? [{ home, belief }] : [];
  });
  const save = async (sql: string, of: typeof rated, idOf: (home: HomeRow) => string) =>
    db.query(sql, [
      of.map(({ home }) => idOf(home)),
      of.map(({ belief }) => belief.mean),
      of.map(({ belief }) => belief.sd),
    ]);
  const flats = rated.filter(({ home }) => home.roomId !== null);
  const houses = rated.filter(({ home }) => home.roomId === null);
  await save(saveSql("rooms", "room_id"), flats, (home) => home.roomId!);
  await save(saveSql("houses", "house_id"), houses, (home) => home.houseId);
}
