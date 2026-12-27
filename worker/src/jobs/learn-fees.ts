import { z } from "zod";

import { defineJob } from "../queue.js";
import { learnFeePriors } from "../trust/fee-priors.js";

export default defineJob({
  name: "learn_fees",
  payload: z.object({ v: z.literal(1) }),
  key: () => "learn-fees",
  retries: 2,
  schedule: { cron: "10 19 * * *", payloads: () => [{ v: 1 }] },
  run: async (_payload, { db, log }) => {
    const { kinds, sites } = await learnFeePriors(db);
    log(`${kinds} usual fees learned by kind of home, ${sites} by site`);
  },
});
