// Pictures an account gave to show its taste. Each belongs to one account: every query names both,
// so another person's picture looks the same as one that never was.
import { rowsOf, type DbPool } from "../db.js";
import { pictureFrom, type PictureLimits } from "./read-listing.js";

const UPLOAD_SIDE = 512;
// The table refuses anything larger too.
export const UPLOAD_LIMITS: PictureLimits = {
  types: ["image/jpeg", "image/png", "image/webp"],
  bytes: 80 * 1024,
  side: UPLOAD_SIDE,
  pixels: UPLOAD_SIDE ** 2,
};

export interface StoredUpload {
  uploadId: string;
  // Pending until the photo model has read it.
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
  if (picture === null) return null;
  const [stored] = await rowsOf<StoredUpload>(
    pool,
    `INSERT INTO public.taste_uploads (account_id, image, mime) VALUES ($1::uuid, $2, $3)
     RETURNING ${VIEW}`,
    [accountId, picture.bytes, picture.mime],
  );
  return stored!;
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

export async function deleteUpload(
  pool: DbPool,
  accountId: string,
  uploadId: string,
): Promise<boolean> {
  const deleted = await rowsOf(
    pool,
    `DELETE FROM public.taste_uploads WHERE upload_id = $2::uuid AND account_id = $1::uuid
     RETURNING 1`,
    [accountId, uploadId],
  );
  return deleted.length > 0;
}
