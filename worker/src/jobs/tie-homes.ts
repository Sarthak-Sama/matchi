import { z } from "zod";

import { defineJob } from "../queue.js";
import { tieAllHomes } from "../trust/dedupe.js";

export default defineJob({
  name: "tie_homes",
  payload: z.object({ v: z.literal(1) }),
  key: () => "tie-homes",
  retries: 2,
  schedule: { cron: "40 18 * * *", payloads: () => [{ v: 1 }] },
  run: async (_payload, { db, signal, log }) => {
    const { homes, untied } = await tieAllHomes(db, signal);
    log(`${homes} homes compared, ${untied} adverts that only looked alike untied`);
  },
});
