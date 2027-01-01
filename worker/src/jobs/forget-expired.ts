import { deleteExpired } from "@tokyo/shared/server";
import { z } from "zod";

import { defineJob } from "../queue.js";

// What a live look found may be kept for a day at most. It is hidden from then on, and this
// deletes it.
export default defineJob({
  name: "forget_expired",
  payload: z.object({ v: z.literal(1) }),
  key: () => "forget-expired",
  retries: 3,
  schedule: { cron: "5 * * * *", payloads: () => [{ v: 1 }] },
  run: async (_payload, { db, log }) => {
    const { houses, rooms } = await deleteExpired(db);
    if (houses + rooms > 0) log(`${houses} homes and ${rooms} rooms deleted`);
  },
});
