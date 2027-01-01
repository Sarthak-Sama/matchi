// Openly licensed photos of rooms, for choosing a look where a home's own photos can't be shown.
// api/data/reference-photos.json is written by a script; without it there are none.
import { readFile } from "node:fs/promises";
import { z } from "zod";

const NumbersSchema = z.object({
  z: z.array(z.number()).min(1).max(64),
  words: z.array(z.number()).max(100),
});

const ReferencePhotoSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,60}$/),
    // Where the web site serves it, such as "/reference-photos/lounge-01.webp".
    picture: z.string().regex(/^\/[\w/-]+\.(?:jpe?g|png|webp|avif)$/),
    // What it shows, for somebody who can't see it.
    about: z.string().min(1).max(120),
    credit: z.string().min(1).max(200),
    licence: z.object({ name: z.string().min(1).max(60), url: z.url() }).strict(),
    sourceUrl: z.url(),
    // By taste_spaces.space_id. The words stand in the order of that space.
    spaces: z.record(z.string(), NumbersSchema),
  })
  .strict();
export type ReferencePhoto = z.infer<typeof ReferencePhotoSchema>;

export const ReferencePhotosSchema = z
  .object({ v: z.literal(1), photos: z.array(ReferencePhotoSchema).max(500) })
  .strict()
  .refine(({ photos }) => new Set(photos.map(({ id }) => id)).size === photos.length, {
    message: "Two reference photos have one id",
  });

const FILE = new URL("../../data/reference-photos.json", import.meta.url);

export async function loadReferencePhotos(file: URL = FILE): Promise<ReferencePhoto[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return ReferencePhotosSchema.parse(JSON.parse(text)).photos;
}
