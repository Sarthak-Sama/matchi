import { siteById } from "@tokyo/shared";
import { enqueue, inTransaction } from "@tokyo/shared/server";
import { z } from "zod";

import { markStillListed, planCrawl, siteToCrawl } from "../changed.js";
import { defineJob } from "../queue.js";
import fetchHouse from "./fetch-house.js";
import readHealth from "./read-health.js";

// Finds the homes a source lists and hands each page to its own job, so a worker that dies halfway
// has only one page to read again.
export default defineJob({
  name: "crawl_source",
  payload: z.object({ v: z.literal(1), sourceId: z.string(), startedAt: z.iso.datetime() }),
  key: ({ sourceId }) => `crawl:${sourceId}`,
  queue: ({ sourceId }) => `site:${sourceId}`,
  // After a crawl that is still going, which would otherwise start over.
  priority: 3,
  retries: 5,
  schedule: {
    cron: "0 */6 * * *",
    payloads: ({ sourceIds }) =>
      sourceIds
        .filter((sourceId) => siteById(sourceId)?.fullList)
        .map((sourceId) => ({ v: 1, sourceId, startedAt: new Date().toISOString() })),
  },
  run: async ({ sourceId, startedAt }, { db, log }) => {
    const site = await siteToCrawl(db, sourceId);
    if (!site?.fullList) return log(`${sourceId} may not be crawled now`);
    const { homes, resting, unchanged } = await planCrawl(db, site, new Date(startedAt));
    await markStillListed(db, sourceId, unchanged);
    await inTransaction(db, async (client) => {
      for (const url of homes)
        await enqueue(client, fetchHouse, { v: 1, sourceId, url, startedAt });
      const crawl = { v: 1, sourceId, startedAt, homes, resting, round: 1 } as const;
      await enqueue(client, readHealth, crawl);
    });
    log(`${sourceId}: ${homes.length} homes to read, ${resting.length} read recently`);
  },
});
