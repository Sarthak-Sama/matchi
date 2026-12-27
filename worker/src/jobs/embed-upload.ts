import { setTimeout as sleep } from "node:timers/promises";

import { SessionStateSchema } from "@tokyo/shared";
import { embedUploadJob, inTransaction, uploadPick, type Db } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { defineJob } from "../queue.js";
import { bytesOf, EMBEDDING_MODEL, readPhoto } from "../understand/embed.js";
import { photoTypeOf, showsStyle } from "../understand/photo-filter.js";
import {
  centred,
  loadStyleSpace,
  styleOf,
  wordScoresOf,
  type SeenPhoto,
} from "../understand/style-space.js";

const MIN_WIDTH = 100;
const BUSY_TRIES = 10;

interface Asked {
  uploadId: string;
  sessionId: string;
}
interface Seen {
  embedding: Float32Array;
  space: string;
  z: number[];
  words: number[];
}

// Null when no room can be seen in it.
async function roomIn(image: Uint8Array): Promise<SeenPhoto | null> {
  const photo = await readPhoto(image);
  if (!photo || photo.width < MIN_WIDTH) return null;
  const { type } = await photoTypeOf(photo.embedding);
  return showsStyle(type) ? { type, embedding: photo.embedding } : null;
}

// The numbers and the pick are saved together, so a second run finds nothing left to do. A turn that
// is being answered holds the conversation, and writing into it then would make that turn fail.
const savePick = (pool: Pool, { uploadId, sessionId }: Asked, seen: Seen) =>
  inTransaction(pool, async (db: Db): Promise<"done" | "busy"> => {
    // The conversation first, then the picture, in the order everything that deletes them does.
    const { rows: sessions } = (await db.query(
      `SELECT s.state, coalesce(s.lease_until >= clock_timestamp(), false) AS busy
       FROM public.agent_sessions s
       WHERE s.id = $1::uuid
         AND s.account_id = (SELECT account_id FROM public.taste_uploads WHERE upload_id = $2::uuid)
       FOR UPDATE OF s`,
      [sessionId, uploadId],
    )) as { rows: { state: unknown; busy: boolean }[] };
    const session = sessions[0];
    if (session?.busy) return "busy";
    const { rows: saved } = await db.query(
      `UPDATE public.taste_uploads SET state = 'ready', embedding = $2, embedding_model = $3,
         style = $4::real[], style_space = $5, word_scores = $6::real[]
       WHERE upload_id = $1::uuid AND state = 'pending' RETURNING 1`,
      [uploadId, bytesOf(seen.embedding), EMBEDDING_MODEL, seen.z, seen.space, seen.words],
    );
    // Deleted, or done by an earlier run.
    if (saved.length === 0) return "done";
    const state = SessionStateSchema.safeParse(session?.state);
    if (!state.success) return "done";
    const evidence = [...state.data.evidence, uploadPick(uploadId, seen)];
    await db.query(
      `UPDATE public.agent_sessions SET state = $2::jsonb, version = version + 1, updated_at = now()
       WHERE id = $1::uuid`,
      [sessionId, JSON.stringify({ ...state.data, evidence })],
    );
    return "done";
  });

/** Reads a picture somebody added, then tells the conversation that asked what it looks like. */
export async function embedUpload(pool: Pool, asked: Asked, waitMs = 2000): Promise<void> {
  const { rows } = await pool.query<{ image: Buffer }>(
    "SELECT image FROM public.taste_uploads WHERE upload_id = $1 AND state = 'pending'",
    [asked.uploadId],
  );
  if (!rows[0]) return;
  const room = await roomIn(rows[0].image);
  if (!room) {
    // Nothing more will be done with it, so it is not kept.
    await pool.query(
      `UPDATE public.taste_uploads SET state = 'failed', image = ''
       WHERE upload_id = $1 AND state = 'pending'`,
      [asked.uploadId],
    );
    return;
  }
  const space = await loadStyleSpace(pool);
  if (!space) throw new Error("There is no style space to measure a picture in");
  const vector = centred(space, room);
  const seen: Seen = {
    embedding: room.embedding,
    space: space.id,
    z: styleOf(space, vector),
    words: wordScoresOf(space, vector),
  };
  for (let tries = 1; (await savePick(pool, asked, seen)) === "busy"; tries++) {
    if (tries === BUSY_TRIES) throw new Error("The conversation stayed busy");
    await sleep(waitMs);
  }
}

export default defineJob({
  ...embedUploadJob,
  run: ({ uploadId, sessionId }, { db }) => embedUpload(db, { uploadId, sessionId }),
});
