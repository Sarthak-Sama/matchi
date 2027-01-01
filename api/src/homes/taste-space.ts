import {
  createRng,
  type HomeSession,
  type HomeVector,
  type StylePicture,
  type StyleRef,
  type TasteSpace,
} from "@tokyo/shared";

import { rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { MAY_SHOW, photosAllowed, ROOM_KEPT, type CardsDeps } from "./cards.js";
import { loadReferencePhotos, type ReferencePhoto } from "./reference-photos.js";

const CHECK_MS = 60_000;

// Word scores are stored in the order Postgres keeps the words, so the order comes from there too.
const SPACE_SQL = `
  SELECT space_id AS "spaceId", dims, house_cov AS covariance,
    ARRAY(SELECT w.word FROM jsonb_object_keys(words) WITH ORDINALITY AS w (word, at)
          ORDER BY w.at) AS words
  FROM public.taste_spaces WHERE active`;

async function loadSpace(pool: DbPool): Promise<TasteSpace | null> {
  const [space] = await rowsOf<TasteSpace>(pool, SPACE_SQL);
  if (!space) return null;
  const side = space.dims + space.words.length;
  if (space.covariance.length !== side * side) {
    throw new Error(`Style space ${space.spaceId} does not fit its own words`);
  }
  return space;
}

// The current style space, or null while there is none. The same object until it changes.
export function createTasteSpace(
  pool: DbPool,
  onError?: (error: unknown) => void,
): () => Promise<TasteSpace | null> {
  let kept: TasteSpace | null = null;
  let checkedAt = -Infinity;
  let loading: Promise<void> | null = null;

  const check = async (): Promise<void> => {
    checkedAt = Date.now();
    try {
      const latest = await loadSpace(pool);
      if (JSON.stringify(latest) !== JSON.stringify(kept)) kept = latest;
    } catch (error) {
      onError?.(error);
    } finally {
      loading = null;
    }
  };

  return async () => {
    if (!loading && Date.now() - checkedAt >= CHECK_MS) loading = check();
    await loading;
    return kept;
  };
}

// ---- Pictures to choose a look by. A page only ever sends their ids back ----

const GRID = 12;
// With fewer there is not much to choose between.
const GRID_LEAST = 4;
const GRID_POOL = 400;
// The oddest photos would otherwise all be in the grid: it looks for pictures far from each other.
const ORDINARY_SHARE = 0.9;
const DISPLAYS = ["none", "owner", "preview", "full"] as const;
const PHOTO_ID = /^photo:(\d{1,18})$/;

interface PhotoRow {
  photoId: string;
  houseId: string;
  roomId: string | null;
  url: string;
  credit: string;
  page: string;
  roomType: string;
  style: number[];
}

const PHOTO_FIELDS = `p.photo_id::text AS "photoId", h.house_id::text AS "houseId",
  p.room_id::text AS "roomId", p.url, coalesce(p.credit, s.name) AS credit, h.url AS page,
  p.room_type AS "roomType", p.style`;

// Photos of the inside, measured in space $2, whose site lets a card show them ($3) or shows them as
// its preview ($4), of homes that may still be shown.
const SHOWABLE = `
  FROM public.house_photos p JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE ${MAY_SHOW} AND p.style_space = $2 AND p.style IS NOT NULL AND p.embedding IS NOT NULL
    AND p.url ~* '^https?://'
    AND (s.photo_display = ANY($3::text[]) OR (s.photo_display = ANY($4::text[]) AND EXISTS (
      SELECT 1 FROM public.rooms r WHERE r.house_id = h.house_id AND r.preview_url = p.url)))
    AND EXISTS (SELECT 1 FROM public.rooms r WHERE r.house_id = h.house_id
      AND (p.room_id IS NULL OR r.room_id = p.room_id) AND ${ROOM_KEPT}`;

const GRID_SQL = `
  SELECT * FROM (
    SELECT DISTINCT ON (h.house_id) ${PHOTO_FIELDS}, md5($5 || ':' || p.photo_id) AS turn
    ${SHOWABLE} AND r.status = 'open')
    ORDER BY h.house_id, turn) one
  ORDER BY turn LIMIT ${String(GRID_POOL)}`;
const OF_HOUSES_SQL = `
  SELECT ${PHOTO_FIELDS} ${SHOWABLE}) AND h.house_id = ANY($5::bigint[]) ORDER BY p.photo_id`;
const BY_ID_SQL = `
  SELECT ${PHOTO_FIELDS}, p.embedding ${SHOWABLE}) AND p.photo_id = ANY($5::bigint[])`;

const distance = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += (a[k]! - b[k]!) ** 2;
  return sum;
};

// Each next one is the farthest from those already taken.
export function spreadOut<T extends { z: readonly number[] }>(
  all: readonly T[],
  seed: number,
): T[] {
  const size = ({ z }: T): number => z.reduce((sum, value) => sum + value * value, 0);
  const ordinary = [...all]
    .sort((a, b) => size(a) - size(b))
    .slice(0, Math.max(GRID, Math.ceil(all.length * ORDINARY_SHARE)));
  if (ordinary.length < GRID_LEAST) return [];
  const taken = [ordinary[createRng(seed).int(ordinary.length)]!];
  const gaps = ordinary.map((one) => distance(one.z, taken[0]!.z));
  while (taken.length < Math.min(GRID, ordinary.length)) {
    const next = ordinary[gaps.indexOf(Math.max(...gaps))]!;
    taken.push(next);
    ordinary.forEach((one, i) => {
      gaps[i] = one === next ? -1 : Math.min(gaps[i]!, distance(one.z, next.z));
    });
  }
  return taken;
}

const SHOWS: Readonly<Record<string, string>> = { lounge: "Shared lounge", kitchen: "Kitchen" };
const ownPicture = (id: string, { url, credit, page, roomType }: PhotoRow): StylePicture => ({
  id,
  url,
  about: SHOWS[roomType] ?? "Room",
  credit,
  licence: null,
  sourceUrl: page,
  isStandIn: false,
});
const referencePicture = (
  id: string,
  { picture, about, credit, licence, sourceUrl }: ReferencePhoto,
  isStandIn: boolean,
): StylePicture => ({ id, url: picture, about, credit, licence, sourceUrl, isStandIn });

interface Measured {
  photo: ReferencePhoto;
  z: number[];
  words: number[];
}

type WordScores = (photo: { roomType: string; embedding: Buffer }) => number[];

// A photo's word scores are not stored, so they are worked out here as the worker does for a home.
async function wordScorer(pool: DbPool, space: TasteSpace): Promise<WordScores> {
  const [row] = await rowsOf<{
    means: Record<string, number[]>;
    vectors: Record<string, number[]>;
  }>(
    pool,
    `SELECT room_means AS means, words AS vectors FROM public.taste_spaces WHERE space_id = $1`,
    [space.spaceId],
  );
  if (!row) throw new Error(`Style space ${space.spaceId} is gone`);
  const { means, vectors } = row;
  return ({ roomType, embedding }) => {
    const mean = means[roomType] ?? means["any"]!;
    return space.words.map((word) =>
      vectors[word]!.reduce((sum, w, i) => sum + w * (embedding.readFloatLE(i * 4) - mean[i]!), 0),
    );
  };
}

// Null for a home this conversation can't see, or one with nothing left to rent.
function vectorOf(ranking: HomeSession, houseId: string): HomeVector | null {
  try {
    return ranking.vector(houseId);
  } catch (error) {
    if ((error as { code?: unknown }).code === "unknown_home") return null;
    throw error;
  }
}

const pictureGone = (): ApiError =>
  new ApiError(
    404,
    "PICTURE_NOT_FOUND",
    "One of those pictures can’t be shown any more. Please choose again from the ones on the page.",
  );
const noStyleYet = (): ApiError =>
  new ApiError(503, "STYLE_UNAVAILABLE", "I can’t learn from pictures right now.");

export interface StyleOf {
  grid(): Promise<StylePicture[]>;
  // Null for a home nothing can stand for.
  pair(a: string, b: string): Promise<(StylePicture | null)[]>;
  refs(ids: readonly string[]): Promise<{ space: string; refs: StyleRef[] }>;
}

// The pictures one conversation may be shown, and what they mean as numbers.
export function createStylePictures(
  deps: CardsDeps & { onError?: (error: unknown) => void },
): (ranking: HomeSession, space: TasteSpace | null, seed: number) => StyleOf {
  const { pool, sample, cardPhotos } = deps;
  const all = DISPLAYS.filter((display) => photosAllowed(cardPhotos, display) === "all");
  const previews = DISPLAYS.filter((display) => photosAllowed(cardPhotos, display) === "preview");
  let references: Promise<ReferencePhoto[]> | null = null;
  let scorer: { spaceId: string; made: Promise<WordScores> } | null = null;

  const photosBy = async <Row extends PhotoRow>(
    sql: string,
    { spaceId }: TasteSpace,
    last: unknown,
  ): Promise<Row[]> =>
    all.length + previews.length === 0
      ? []
      : rowsOf<Row>(pool, sql, [sample, spaceId, all, previews, last]);

  const measured = async ({ spaceId, dims, words }: TasteSpace): Promise<Measured[]> => {
    // A broken file must not take home search down with it.
    references ??= loadReferencePhotos().catch((error: unknown) => {
      deps.onError?.(error);
      return [];
    });
    return (await references).flatMap((photo) => {
      const numbers = photo.spaces[spaceId];
      const fits = numbers?.z.length === dims && numbers.words.length === words.length;
      return fits ? [{ photo, ...numbers }] : [];
    });
  };

  const scoresIn = (space: TasteSpace): Promise<WordScores> => {
    if (scorer?.spaceId !== space.spaceId) {
      const entry = { spaceId: space.spaceId, made: wordScorer(pool, space) };
      scorer = entry;
      entry.made.catch(() => {
        if (scorer === entry) scorer = null;
      });
    }
    return scorer.made;
  };

  return (ranking, space, seed) => {
    const lookOf = (houseId: string): { vector: HomeVector; look: StyleRef } | null => {
      if (!space) return null;
      const vector = vectorOf(ranking, houseId);
      if (vector?.look?.space !== space.spaceId) return null;
      const { z, words } = vector.look;
      return { vector, look: { photo: `home:${houseId}`, z, words } };
    };

    // Each home's own photo that is most like the home as a whole, or else the open one that is.
    const ofHomes = async (houseIds: readonly string[]): Promise<(StylePicture | null)[]> => {
      if (!space) return houseIds.map(() => null);
      const stored = houseIds.filter((id) => /^\d{1,18}$/.test(id));
      const [photos, open] = await Promise.all([
        photosBy<PhotoRow>(OF_HOUSES_SQL, space, stored),
        measured(space),
      ]);
      const used = new Set<Measured>();
      return houseIds.map((houseId) => {
        const known = lookOf(houseId);
        if (!known) return null;
        const { vector, look } = known;
        const nearest = <T>(from: readonly T[], z: (one: T) => readonly number[]): T | undefined =>
          from.reduce<T | undefined>(
            (best, one) =>
              best && distance(z(best), look.z) <= distance(z(one), look.z) ? best : one,
            undefined,
          );
        const own = nearest(
          photos.filter(
            (photo) =>
              photo.houseId === houseId && (photo.roomId === null || photo.roomId === vector.room),
          ),
          ({ style }) => style,
        );
        if (own) return ownPicture(look.photo, own);
        const like = nearest(
          open.filter((one) => !used.has(one)),
          ({ z }) => z,
        );
        if (!like) return null;
        used.add(like);
        return referencePicture(look.photo, like.photo, true);
      });
    };

    return {
      async grid() {
        if (!space) return [];
        const open = spreadOut(await measured(space), seed);
        if (open.length > 0) {
          return open.map(({ photo }) => referencePicture(`ref:${photo.id}`, photo, false));
        }
        const photos = await photosBy<PhotoRow>(GRID_SQL, space, String(seed));
        const varied = spreadOut(
          photos.map((photo) => ({ photo, z: photo.style })),
          seed,
        );
        return varied.map(({ photo }) => ownPicture(`photo:${photo.photoId}`, photo));
      },

      pair: (a, b) => ofHomes([a, b]),

      async refs(ids) {
        if (!space) throw noStyleYet();
        const photoIds = ids.flatMap((id) => PHOTO_ID.exec(id)?.[1] ?? []);
        const houseIds = ids.flatMap((id) => (id.startsWith("home:") ? [id.slice(5)] : []));
        const [photos, open, ofHouses, scores] = await Promise.all([
          photoIds.length > 0
            ? photosBy<PhotoRow & { embedding: Buffer }>(BY_ID_SQL, space, photoIds)
            : [],
          measured(space),
          houseIds.length > 0 ? ofHomes(houseIds) : [],
          photoIds.length > 0 ? scoresIn(space) : null,
        ]);
        const known = new Map<string, StyleRef>([
          ...open.map(({ photo, z, words }): [string, StyleRef] => {
            const id = `ref:${photo.id}`;
            return [id, { photo: id, z, words }];
          }),
          ...photos.map((photo): [string, StyleRef] => {
            const id = `photo:${photo.photoId}`;
            return [id, { photo: id, z: photo.style, words: scores!(photo) }];
          }),
          // The home's own numbers, whichever picture stood for it: they are what ranks.
          ...ofHouses.flatMap((picture): [string, StyleRef][] =>
            picture ? [[picture.id, lookOf(picture.id.slice(5))!.look]] : [],
          ),
        ]);
        const refs = ids.map((id) => {
          const ref = known.get(id);
          if (!ref) throw pictureGone();
          return ref;
        });
        return { space: space.spaceId, refs };
      },
    };
  };
}
