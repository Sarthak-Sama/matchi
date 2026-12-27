import { checkRoom, checkRoomJob } from "@tokyo/shared/server";

import { defineJob } from "../queue.js";

export default defineJob({
  ...checkRoomJob,
  run: async ({ roomId }, { db, log }) => {
    const { rows } = await db.query("SELECT 1 FROM public.rooms WHERE room_id = $1", [roomId]);
    if (rows.length === 0) return;
    const { result, opened } = await checkRoom(db, roomId);
    log(`room ${roomId}: ${result}${opened ? "" : ", page not opened"}`);
  },
});
