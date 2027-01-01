// Pictures an account gave to show its taste. Each belongs to one account: every query names both,
// so another person's picture looks the same as one that never was.
import { embedUploadJob, enqueue, inTransaction, type Db } from "@tokyo/shared/server";

import { homeDb, rowsOf, type DbPool } from "../db.js";
import { ApiError } from "../errors.js";
import { pictureFrom, type Picture, type PictureLimits } from "./read-listing.js";

const UPLOAD_SIDE = 512;
export const UPLOADS_KEPT = 20;
// The table refuses anything larger too.
export const UPLOAD_LIMITS: PictureLimits = {
  types: ["image/jpeg", "image/png", "image/webp"],
  bytes: 80 * 1024,
  side: UPLOAD_SIDE,
  pixels: UPLOAD_SIDE ** 2,
};

export interface StoredUpload {
  uploadId: string;
  // Pending until the photo model has read it. Failed: no room can be seen in it.
  state: "pending" | "ready" | "failed";
}

const VIEW = `upload_id AS "uploadId", state`;

// Null when it is not a picture of an allowed kind and size. What is stored carries no metadata,
// such as where a photo was taken.
export async function storeUpload(
  pool: DbPool,
  accountId: string,
  base64: string,
): Promise<StoredUpload | null> {
  const picture = pictureFrom(base64, UPLOAD_LIMITS);
  return picture && insertUpload(pool, accountId, picture);
}

async function insertUpload(
  db: DbPool,
  accountId: string,
  picture: Picture,
): Promise<StoredUpload> {
  const [stored] = await rowsOf<StoredUpload>(
    db,
    `INSERT INTO public.taste_uploads (account_id, image, mime) VALUES ($1::uuid, $2, $3)
     RETURNING ${VIEW}`,
    [accountId, picture.bytes, picture.mime],
  );
  return stored!;
}

// The worker makes the queue's tables when it first starts.
const NO_QUEUE = new Set(["3F000", "42883"]);

// Keeps the picture and hands it to the worker, both or neither. Only for a conversation of the
// account's own.
export async function keepUpload(
  pool: DbPool,
  { accountId, sessionId }: { accountId: string; sessionId: string },
  picture: Picture,
): Promise<StoredUpload> {
  try {
    return await inTransaction(homeDb(pool), async (db) => {
      // One at a time for an account, so several at once can't pass the limit together.
      await db.query("SELECT 1 FROM auth.users WHERE id = $1::uuid FOR NO KEY UPDATE", [accountId]);
      await db.query(
        "DELETE FROM public.taste_uploads WHERE account_id = $1::uuid AND state = 'failed'",
        [accountId],
      );
      const [kept] = await rowsOf<{ count: number }>(
        db,
        "SELECT count(*)::int AS count FROM public.taste_uploads WHERE account_id = $1::uuid",
        [accountId],
      );
      if (kept!.count >= UPLOADS_KEPT) {
        throw new ApiError(
          409,
          "TOO_MANY_PICTURES",
          `I keep up to ${String(UPLOADS_KEPT)} of your pictures. Delete one to add another.`,
        );
      }
      const stored = await insertUpload(db, accountId, picture);
      await enqueue(db, embedUploadJob, { v: 1, uploadId: stored.uploadId, sessionId });
      return stored;
    });
  } catch (err) {
    if (!NO_QUEUE.has((err as { code?: string }).code ?? "")) throw err;
    throw new ApiError(503, "PICTURES_UNREAD", "I can’t read pictures right now. Try again later.");
  }
}

export async function findUpload(
  pool: DbPool,
  accountId: string,
  uploadId: string,
): Promise<StoredUpload | null> {
  const [found] = await rowsOf<StoredUpload>(
    pool,
    `SELECT ${VIEW} FROM public.taste_uploads WHERE upload_id = $2::uuid AND account_id = $1::uuid`,
    [accountId, uploadId],
  );
  return found ?? null;
}

// What the picture taught goes with it, from every conversation of the account and from what is
// remembered. A conversation's version moves on, so a turn still writing can't put it back.
async function forgetPick(db: Db, accountId: string, uploadId: string): Promise<void> {
  const taught = { chosen: [{ photo: `upload:${uploadId}` }] };
  await db.query(
    `UPDATE public.agent_sessions SET version = version + 1,
       state = jsonb_set(state, '{evidence}', (
         SELECT coalesce(jsonb_agg(item ORDER BY at), '[]'::jsonb)
         FROM jsonb_array_elements(state->'evidence') WITH ORDINALITY AS log (item, at)
         WHERE NOT item @> $2::jsonb))
     WHERE account_id = $1::uuid AND state->'evidence' @> jsonb_build_array($2::jsonb)`,
    [accountId, JSON.stringify(taught)],
  );
  await db.query(
    `WITH gone AS (
       DELETE FROM public.memories
       WHERE account_id = $1::uuid AND item @> jsonb_build_object('evidence', $2::jsonb)
       RETURNING memory_id)
     DELETE FROM public.memory_recalls WHERE memory_id IN (SELECT memory_id FROM gone)`,
    [accountId, JSON.stringify(taught)],
  );
}

export async function deleteUpload(
  pool: DbPool,
  accountId: string,
  uploadId: string,
): Promise<boolean> {
  if ((await findUpload(pool, accountId, uploadId)) === null) return false;
  return inTransaction(homeDb(pool), async (db) => {
    // Conversations first, as the worker does, which may be writing the pick into one of them.
    await db.query(
      "SELECT 1 FROM public.agent_sessions WHERE account_id = $1::uuid ORDER BY id FOR UPDATE",
      [accountId],
    );
    const deleted = await rowsOf(
      db,
      `DELETE FROM public.taste_uploads WHERE upload_id = $2::uuid AND account_id = $1::uuid
       RETURNING 1`,
      [accountId, uploadId],
    );
    await forgetPick(db, accountId, uploadId);
    return deleted.length > 0;
  });
}
