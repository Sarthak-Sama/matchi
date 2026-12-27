// From a home's photos to the numbers ranking uses. Each photo is opened once and never kept.
import type { Look, PhotoReading } from "@tokyo/shared";
import { openPhoto, type OpenOptions } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { runIfMain } from "../cli.js";
import { withLocalPool } from "../db.js";
import { bytesOf, dot, EMBEDDING_MODEL, floatsFrom, readPhoto } from "./embed.js";
import {
  isInside,
  photoTypeOf,
  showsStyle,
  typeFromLabel,
  type PhotoType,
} from "./photo-filter.js";
import {
  buildStyleSpace,
  centred,
  homeVector,
  loadStyleSpace,
  saveStyleSpace,
  styleOf,
  wordScoresOf,
  type SeenHome,
  type StyleSpace,
} from "./style-space.js";
import { CHECKED_WORDS, CONDITION, contrastOf, STYLE_WORDS } from "./words.js";

const PHOTOS_A_HOME = 3;
// Unlabelled sets start with building fronts and plans, so a few more may be opened to find rooms.
const OPENED_A_HOME = 6;
const MIN_WIDTH = 100;
const GOOD_WIDTH = 240;
// Enough to see how rooms differ. A larger set later gives a better space: see rebuildStyleSpace.
const MIN_REFERENCE_PHOTOS = 40;
const MIN_REFERENCE_HOMES = 15;

const NEW_CONDITION = 0.9;
const CONDITION_A_YEAR = 0.012;
const LOWEST_FROM_AGE = 0.3;
const AGE_SD = 0.15;
const RENOVATED_AS_OLD_AS = 5;
const NO_AGE = { mean: 0.5, sd: 0.25 };
// The spread was measured on 26 free photos. The other two are guesses until 300 hand labels fit them.
const CONDITION_SPREAD = 0.025;
const CONDITION_SLOPE = 1;
const PHOTO_CONDITION_SD = 0.2;

// Half a spread above the usual home.
const SHOWS_WORD = 0.5;

interface PhotoRow {
  photo_id: string;
  url: string;
  tags: string[] | null;
  room_type: string | null;
  embedding: Buffer | null;
  embedding_model: string | null;
}

interface Home {
  houseId: string;
  // Set for a flat, which has photos of its own. A share house is read as one.
  roomId: string | null;
  sourceId: string;
  yearBuilt: number | null;
  yearRenovated: number | null;
  photos: PhotoRow[];
}

const HOMES_SQL = `
  WITH homes AS (
    SELECT DISTINCT h.house_id, CASE WHEN r.room_type = 'unit' THEN r.room_id END AS room_id,
      h.source_id, h.year_built, h.year_renovated
    FROM public.rooms r JOIN public.houses h USING (house_id)
    WHERE $1::bigint[] IS NULL OR r.room_id = ANY($1::bigint[]))
  SELECT x.house_id::text AS "houseId", x.room_id::text AS "roomId", x.source_id AS "sourceId",
    x.year_built AS "yearBuilt", x.year_renovated AS "yearRenovated", p.photo_id::text, p.url,
    p.tags, p.room_type, p.embedding, p.embedding_model
  FROM homes x JOIN public.house_photos p
    ON p.house_id = x.house_id AND p.room_id IS NOT DISTINCT FROM x.room_id
  ORDER BY x.house_id, x.room_id, p.photo_id`;

async function loadHomes(pool: Pool, roomIds: readonly string[] | null): Promise<Home[]> {
  const { rows } = await pool.query<Omit<Home, "photos"> & PhotoRow>(HOMES_SQL, [roomIds]);
  const homes = new Map<string, Home>();
  for (const { houseId, roomId, sourceId, yearBuilt, yearRenovated, ...photo } of rows) {
    const key = `${houseId} ${roomId}`;
    const home = homes.get(key) ?? {
      houseId,
      roomId,
      sourceId,
      yearBuilt,
      yearRenovated,
      photos: [],
    };
    home.photos.push(photo);
    homes.set(key, home);
  }
  return [...homes.values()];
}

const wasRead = (photo: PhotoRow): boolean => photo.embedding_model === EMBEDDING_MODEL;

const labelOf = (photo: PhotoRow): PhotoType | null => typeFromLabel((photo.tags ?? []).join(" "));

const wantedTypes = (home: Home): PhotoType[] =>
  home.roomId === null ? ["lounge", "kitchen", "room"] : ["room", "kitchen", "bath"];

// In a flat the living room is the main room.
const typeIn = (home: Home, type: PhotoType): PhotoType =>
  home.roomId !== null && type === "lounge" ? "room" : type;

function nextPhoto(home: Home, tried: ReadonlySet<string>): PhotoRow | null {
  const read = home.photos.filter(wasRead);
  const inside = read.filter((photo) => isInside(photo.room_type));
  if (inside.length >= PHOTOS_A_HOME) return null;
  if (new Set([...read.map((photo) => photo.photo_id), ...tried]).size >= OPENED_A_HOME)
    return null;
  const have = new Set(inside.map((photo) => photo.room_type));
  const left = home.photos
    .filter((photo) => !wasRead(photo) && !tried.has(photo.photo_id))
    .filter((photo) => photo.room_type !== "floor_plan")
    .map((photo) => {
      const label = labelOf(photo);
      return { photo, type: label && typeIn(home, label) };
    });
  for (const wanted of wantedTypes(home)) {
    const match = have.has(wanted) ? undefined : left.find(({ type }) => type === wanted);
    if (match) return match.photo;
  }
  return left.find(({ type }) => type === null)?.photo ?? null;
}

// The site knows its own rooms better than the model does, but plans do get labelled as rooms.
const settledType = (label: PhotoType | null, seen: PhotoType): PhotoType =>
  label !== null && isInside(label) && seen !== "floor_plan" ? label : seen;

// The numbers go in, the picture is dropped. True when it could be read.
async function savePhoto(
  pool: Pool,
  home: Home,
  photo: PhotoRow,
  bytes: Uint8Array,
): Promise<boolean> {
  const numbers = await readPhoto(bytes);
  const seen = numbers && (await photoTypeOf(numbers.embedding));
  const type = seen ? typeIn(home, settledType(labelOf(photo), seen.type)) : "other";
  const isUseful = numbers !== null && isInside(type) && numbers.width >= MIN_WIDTH;
  photo.room_type = type;
  photo.embedding = isUseful ? bytesOf(numbers.embedding) : null;
  photo.embedding_model = EMBEDDING_MODEL;
  await pool.query(
    `UPDATE public.house_photos SET sha256 = $2, phash = $3, room_type = $4, confidence = $5,
       quality = $6, embedding = $7, embedding_model = $8 WHERE photo_id = $1`,
    [
      photo.photo_id,
      numbers?.sha256 ?? null,
      numbers?.phash ?? null,
      type,
      seen?.confidence ?? null,
      numbers && Math.min(1, numbers.width / GOOD_WIDTH),
      photo.embedding,
      EMBEDDING_MODEL,
    ],
  );
  return numbers !== null;
}

const seenHome = (home: Home): SeenHome => ({
  shareHouse: home.roomId === null,
  photos: home.photos
    .filter((photo) => wasRead(photo) && photo.embedding && showsStyle(photo.room_type))
    .map((photo) => ({ type: photo.room_type!, embedding: floatsFrom(photo.embedding!) })),
});

function conditionFromAge({ yearBuilt, yearRenovated }: Home): { mean: number; sd: number } {
  const thisYear = new Date().getFullYear();
  const ages = [
    yearBuilt === null ? null : thisYear - yearBuilt,
    yearRenovated === null ? null : thisYear - yearRenovated + RENOVATED_AS_OLD_AS,
  ].filter((age) => age !== null);
  if (ages.length === 0) return NO_AGE;
  const age = Math.max(0, Math.min(...ages));
  return { mean: Math.max(LOWEST_FROM_AGE, NEW_CONDITION - CONDITION_A_YEAR * age), sd: AGE_SD };
}

// The building's age and the photos, each counted by how sure it is.
function conditionOf(home: Home, photos: readonly number[]): { mean: number; sd: number } {
  const age = conditionFromAge(home);
  const ofAge = 1 / age.sd ** 2;
  const ofPhotos = photos.length / PHOTO_CONDITION_SD ** 2;
  const seen = photos.reduce((sum, value) => sum + value, 0) / photos.length;
  return {
    mean: (age.mean * ofAge + seen * ofPhotos) / (ofAge + ofPhotos),
    sd: Math.sqrt(1 / (ofAge + ofPhotos)),
  };
}

interface PhotoScores {
  photoId: string;
  style: number[] | null;
  words: number[];
  condition: number;
}

function scorePhotos(space: StyleSpace, condition: Float32Array, home: Home): PhotoScores[] {
  return home.photos.flatMap((photo) => {
    if (!wasRead(photo) || !photo.embedding || !isInside(photo.room_type)) return [];
    const vector = centred(space, {
      type: photo.room_type!,
      embedding: floatsFrom(photo.embedding),
    });
    const kept = dot(vector, condition) / CONDITION_SPREAD;
    const styled = showsStyle(photo.room_type);
    return {
      photoId: photo.photo_id,
      style: styled ? styleOf(space, vector) : null,
      words: styled ? wordScoresOf(space, vector) : [],
      condition: 1 / (1 + Math.exp(-CONDITION_SLOPE * kept)),
    };
  });
}

const NOTHING_READ: PhotoReading = {
  style: null,
  wordScores: null,
  stylePhotos: 0,
  condition: null,
  conditionSd: null,
  looks: [],
};

// Without a photo of the inside everything stays empty, and ranking falls back on the year.
function readingOf(space: StyleSpace, home: Home, photos: readonly PhotoScores[]): PhotoReading {
  if (photos.length === 0) return NOTHING_READ;
  const vector = homeVector(space, seenHome(home));
  const wordScores = vector && wordScoresOf(space, vector);
  const looks: Look[] = space.words.flatMap((word, w) => {
    const photoIds = photos.filter((p) => p.words[w]! >= SHOWS_WORD).map((p) => p.photoId);
    return (wordScores?.[w] ?? 0) >= SHOWS_WORD && photoIds.length > 0 ? [{ word, photoIds }] : [];
  });
  const condition = conditionOf(
    home,
    photos.map((photo) => photo.condition),
  );
  return {
    style: vector && styleOf(space, vector),
    wordScores,
    stylePhotos: photos.filter((photo) => photo.style).length,
    condition: condition.mean,
    conditionSd: condition.sd,
    looks,
  };
}

// updated_at moves only when a number did, so open pages fetch only real changes.
async function saveReading(
  pool: Pool,
  space: StyleSpace,
  home: Home,
  reading: PhotoReading,
): Promise<void> {
  const values = [
    home.roomId ?? home.houseId,
    reading.style,
    reading.wordScores,
    reading.condition,
    reading.conditionSd,
    JSON.stringify(reading.looks),
  ];
  if (home.roomId !== null) {
    await pool.query(
      `UPDATE public.rooms SET style = $2::real[], word_scores = $3::real[], condition = $4::real,
         condition_sd = $5::real, looks = $6::jsonb, updated_at = now()
       WHERE room_id = $1 AND (style, word_scores, condition, condition_sd, looks)
         IS DISTINCT FROM ($2::real[], $3::real[], $4::real, $5::real, $6::jsonb)`,
      values,
    );
    return;
  }
  await pool.query(
    `UPDATE public.houses SET style = $2::real[], word_scores = $3::real[], condition = $4::real,
       condition_sd = $5::real, looks = $6::jsonb, style_space = $7, style_photos = $8,
       updated_at = now()
     WHERE house_id = $1
       AND (style, word_scores, condition, condition_sd, looks, style_space, style_photos)
       IS DISTINCT FROM ($2::real[], $3::real[], $4::real, $5::real, $6::jsonb, $7, $8::int)`,
    [...values, reading.style && space.id, reading.stylePhotos],
  );
}

async function numberHomes(pool: Pool, space: StyleSpace, homes: readonly Home[]): Promise<number> {
  const condition = await contrastOf(CONDITION);
  let styled = 0;
  for (const home of homes) {
    const photos = scorePhotos(space, condition, home);
    if (photos.length > 0) {
      await pool.query(
        `UPDATE public.house_photos p SET condition = x.condition, style = CASE
             WHEN jsonb_typeof(x.style) = 'array'
             THEN ARRAY(SELECT jsonb_array_elements_text(x.style)::real) END,
           style_space = CASE WHEN jsonb_typeof(x.style) = 'array' THEN $2 END
         FROM jsonb_to_recordset($1::jsonb) AS x("photoId" bigint, condition real, style jsonb)
         WHERE p.photo_id = x."photoId"`,
        [JSON.stringify(photos), space.id],
      );
    }
    const reading = readingOf(space, home, photos);
    if (reading.style) styled++;
    await saveReading(pool, space, home, reading);
  }
  return styled;
}

const REAL_ROOMS_SQL = `
  SELECT r.room_id::text AS id FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE $1 OR s.kind <> 'sample'`;

export interface SpaceOptions {
  minPhotos?: number;
  minHomes?: number;
  // Invented homes never shape the real space. A proof on a stand-in site has no others.
  includeSamples?: boolean;
}

// Makes the space from every photo read so far and numbers those homes again. Opens nothing.
export async function rebuildStyleSpace(
  pool: Pool,
  options: SpaceOptions = {},
): Promise<StyleSpace | null> {
  const { rows } = await pool.query<{ id: string }>(REAL_ROOMS_SQL, [
    options.includeSamples ?? false,
  ]);
  const homes = await loadHomes(
    pool,
    rows.map((row) => row.id),
  );
  const seen = homes.map(seenHome).filter((home) => home.photos.length > 0);
  const photos = seen.reduce((sum, home) => sum + home.photos.length, 0);
  if (photos < (options.minPhotos ?? MIN_REFERENCE_PHOTOS)) return null;
  if (seen.length < (options.minHomes ?? MIN_REFERENCE_HOMES)) return null;
  const described = new Map<string, Float32Array>();
  for (const word of CHECKED_WORDS) described.set(word, await contrastOf(STYLE_WORDS[word]!));
  const before = await loadStyleSpace(pool);
  const taught = new Map(
    (before?.words ?? []).flatMap((word, i) =>
      described.has(word) ? [] : [[word, before!.wordVectors[i]!] as const],
    ),
  );
  return useStyleSpace(pool, buildStyleSpace(seen, described, taught));
}

// Switches to this space and numbers every home whose photos were read. Opens nothing.
export async function useStyleSpace(pool: Pool, next: StyleSpace): Promise<StyleSpace> {
  const space = await saveStyleSpace(pool, next);
  await numberHomes(pool, space, await loadHomes(pool, null));
  return space;
}

export interface PhotosRead {
  homes: number;
  // Photos opened now, and of those the ones that could not be opened or read.
  opened: number;
  failed: number;
  homesWithStyle: number;
  // Null until enough homes were seen to know how rooms differ. The photos already read still count.
  spaceId: string | null;
}

// Photos cut off a person's screen, for one home. Nothing about them is saved here, and only
// numbers go back. Null until there is a space to number them in.
export async function readScreenPhotos(
  pool: Pool,
  { shareHouse, yearBuilt }: { shareHouse: boolean; yearBuilt: number | null },
  pictures: readonly Uint8Array[],
): Promise<PhotoReading | null> {
  const space = await loadStyleSpace(pool);
  if (!space) return null;
  const home: Home = {
    houseId: "",
    roomId: shareHouse ? null : "",
    sourceId: "",
    yearBuilt,
    yearRenovated: null,
    photos: [],
  };
  for (const [i, bytes] of pictures.entries()) {
    const numbers = await readPhoto(bytes);
    if (!numbers) continue;
    const type = typeIn(home, (await photoTypeOf(numbers.embedding)).type);
    if (!isInside(type) || numbers.width < MIN_WIDTH) continue;
    home.photos.push({
      photo_id: `screen:${i}`,
      url: "",
      tags: null,
      room_type: type,
      embedding: bytesOf(numbers.embedding),
      embedding_model: EMBEDDING_MODEL,
    });
  }
  const scores = scorePhotos(space, await contrastOf(CONDITION), home);
  return readingOf(space, home, scores);
}

// Call after a closer look: reads what those homes still lack, then fills in their numbers.
export async function readHomePhotos(
  pool: Pool,
  roomIds: readonly string[],
  options: OpenOptions & SpaceOptions = {},
): Promise<PhotosRead> {
  const homes = await loadHomes(pool, roomIds);
  const result: PhotosRead = {
    homes: homes.length,
    opened: 0,
    failed: 0,
    homesWithStyle: 0,
    spaceId: null,
  };
  const readHome = async (home: Home): Promise<void> => {
    const tried = new Set<string>();
    for (let photo = nextPhoto(home, tried); photo; photo = nextPhoto(home, tried)) {
      tried.add(photo.photo_id);
      const bytes = await openPhoto(pool, home.sourceId, photo.url, options);
      result.opened++;
      if (!bytes || !(await savePhoto(pool, home, photo, bytes))) result.failed++;
    }
  };
  // Each site has its own pace, so sites need not wait for each other.
  const sources = [...new Set(homes.map((home) => home.sourceId))];
  await Promise.all(
    sources.map(async (sourceId) => {
      for (const home of homes.filter((h) => h.sourceId === sourceId)) await readHome(home);
    }),
  );
  const active = await loadStyleSpace(pool);
  const space = active ?? (await rebuildStyleSpace(pool, options));
  if (!space) return result;
  return { ...result, homesWithStyle: await numberHomes(pool, space, homes), spaceId: space.id };
}

runIfMain(import.meta.url, () =>
  withLocalPool(async (pool) => {
    const space = await rebuildStyleSpace(pool);
    console.log(space ? `Style space ${space.id} is in use` : "Too few photos were read so far");
  }),
);
