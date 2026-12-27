import { lookCloser, lookCloserJob } from "@tokyo/shared/server";

import { defineJob } from "../queue.js";
import { readHomePhotos } from "../understand/house-style.js";

export default defineJob({
  ...lookCloserJob,
  run: async ({ roomId }, { db, log }) => {
    // Live homes are deleted after a day, so one may be gone by now.
    const { rows } = await db.query("SELECT 1 FROM public.rooms WHERE room_id = $1", [roomId]);
    if (rows.length === 0) return;
    const { problem } = await lookCloser(db, roomId);
    if (problem) return log(`room ${roomId}: ${problem}`);
    // Without photo numbers a home is still ranked, on its age.
    await readHomePhotos(db, [roomId]).catch((error: unknown) =>
      log(`room ${roomId}: photos not read: ${String(error)}`),
    );
  },
});
