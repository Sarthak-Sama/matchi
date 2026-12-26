import type { TasteSpace } from "@tokyo/shared";

import { rowsOf, type DbPool } from "../db.js";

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
