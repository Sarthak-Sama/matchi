import { proveHome, proveHomeJob } from "@tokyo/shared/server";

import { defineJob } from "../queue.js";

export default defineJob({
  ...proveHomeJob,
  run: async (flat, { db, log }) => {
    const { pagesRead, homes } = await proveHome(db, flat);
    log(`other adverts of a flat in ${flat.ward}: ${pagesRead} pages, ${homes} homes read`);
  },
});
