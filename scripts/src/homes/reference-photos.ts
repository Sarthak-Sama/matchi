// pnpm homes:reference-photos
// Measures the openly licensed photos of rooms in the database's current style space, and writes the
// numbers into api/data/reference-photos.json. Only reads the database. Run it again whenever the
// space changes: a photo without numbers in the current space is never shown.
import { readFile, writeFile } from "node:fs/promises";

import type { Pool } from "pg";

import { repoPath } from "../eval/repo.js";
import { requireDatabaseUrl, runIfMain } from "../lib/cli.js";
import { withPool } from "../lib/db.js";

const MANIFEST = repoPath("api/data/reference-photos.json");
// What the space in use before this one needs, while the site and the worker change over.
const SPACES_KEPT = 2;

interface Numbers {
  z: number[];
  words: number[];
}
interface Manifest {
  v: 1;
  photos: { id: string; picture: string; spaces: Record<string, Numbers> }[];
}

interface Space {
  id: string;
}
interface WorkerModules {
  loadStyleSpace(pool: Pool): Promise<Space | null>;
  readPhoto(bytes: Uint8Array): Promise<{ embedding: Float32Array } | null>;
  photoTypeOf(embedding: Float32Array): Promise<{ type: string }>;
  showsStyle(type: string): boolean;
  centred(space: Space, photo: { type: string; embedding: Float32Array }): Float32Array;
  styleOf(space: Space, vector: Float32Array): number[];
  wordScoresOf(space: Space, vector: Float32Array): number[];
}

// Scripts must not depend on the worker; a static import would leave this package's rootDir.
async function workerModules(): Promise<WorkerModules> {
  const parts: object[] = await Promise.all(
    ["embed", "photo-filter", "style-space"].map(
      (file) =>
        import(/* @vite-ignore */ repoPath(`worker/src/understand/${file}.ts`)) as Promise<object>,
    ),
  );
  return Object.assign({}, ...parts) as WorkerModules;
}

const rounded = (values: readonly number[]): number[] =>
  values.map((value) => Number(value.toFixed(5)));

async function measure(worker: WorkerModules, space: Space, picture: string): Promise<Numbers> {
  const photo = await worker.readPhoto(await readFile(repoPath(`web/public${picture}`)));
  if (!photo) throw new Error(`${picture} is not a picture that can be read`);
  const { embedding } = photo;
  const { type } = await worker.photoTypeOf(embedding);
  if (!worker.showsStyle(type)) throw new Error(`${picture} looks like ${type}, not a room`);
  const vector = worker.centred(space, { type, embedding });
  return {
    z: rounded(worker.styleOf(space, vector)),
    words: rounded(worker.wordScoresOf(space, vector)),
  };
}

export async function measureReferencePhotos(pool: Pool): Promise<string> {
  const worker = await workerModules();
  const space = await worker.loadStyleSpace(pool);
  if (!space) throw new Error("There is no style space yet. The worker makes one from homes.");

  const manifest = JSON.parse(await readFile(MANIFEST, "utf8")) as Manifest;
  for (const photo of manifest.photos) {
    const others = Object.entries(photo.spaces).filter(([id]) => id !== space.id);
    const numbers = await measure(worker, space, photo.picture);
    photo.spaces = Object.fromEntries([
      ...others.slice(-(SPACES_KEPT - 1)),
      [space.id, numbers] as const,
    ]);
  }
  await writeFile(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  return `Measured ${manifest.photos.length} reference photos in ${space.id}`;
}

async function main(): Promise<void> {
  requireDatabaseUrl("pnpm homes:reference-photos");
  console.log(await withPool(measureReferencePhotos));
}

runIfMain(import.meta.url, main);
