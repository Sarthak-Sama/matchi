import { readFile } from "node:fs/promises";

import { siteById, type Site } from "@tokyo/shared";
import { deleteExpired } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { markStillListed, planCrawl, siteToCrawl } from "./changed.js";
import { flagValue, hasFlag, runIfMain } from "./cli.js";
import { withLocalPool } from "./db.js";
import { importFeed } from "./feed.js";
import { fetchHouse } from "./jobs/fetch-house.js";
import { judgeCrawl, MAX_ROUNDS, type Crawl, type Verdict } from "./jobs/read-health.js";
import { prepareQueue } from "./queue.js";
import { registerSampleSite, registerSources, SOURCES } from "./sources.js";

const USAGE = `Usage:
  pnpm worker:once --register-sources
  pnpm worker:once --register-sample-site
  pnpm worker:once --source <id> [--max-pages N] [--again] [--accept-drop]
  pnpm worker:once --source <id> --feed <file> [--accept-drop]`;
const DEFAULT_MAX_PAGES = 5000;
// A crawl that was cut off carries on; after this long it starts afresh.
const RESUME_MS = 6 * 60 * 60 * 1000;

// The same steps as the jobs, one after the other in this process.
async function crawl(pool: Pool, site: Site, startedAt: Date, maxPages: number): Promise<Verdict> {
  const { homes, resting, unchanged } = await planCrawl(pool, site, startedAt);
  await markStillListed(pool, site.id, unchanged);
  console.log(`${homes.length} homes to read, ${resting.length} read recently`);
  const crawled: Crawl = {
    sourceId: site.id,
    startedAt: startedAt.toISOString(),
    homes,
    resting,
  };
  let opened = 0;
  let toRead = homes;
  for (let round = 1; round <= MAX_ROUNDS && toRead.length > 0; round++) {
    const missed: string[] = [];
    for (const url of toRead) {
      if (opened >= maxPages) break;
      const look = await fetchHouse(pool, { ...crawled, url });
      if (!look) continue;
      opened++;
      console.log(
        `  ${opened} of ${homes.length}: ${look.rooms} rooms (${look.free} free), ` +
          `${look.rejected} rows dropped ${url}`,
      );
      if (look.stopped) console.log(`  ${look.stopped}. ${look.detail ?? ""}`);
      if (look.pagesRead === 0) missed.push(url);
    }
    toRead = missed;
  }
  return judgeCrawl(pool, crawled, { acceptDrop: hasFlag("--accept-drop") });
}

async function crawlByHand(pool: Pool, sourceId: string, maxPages: number): Promise<void> {
  const site = await siteToCrawl(pool, sourceId);
  if (!site?.fullList) {
    throw new Error(`${sourceId} may not be crawled now: off, paused, or not a source to keep`);
  }
  const startedAt = new Date(Date.now() - (hasFlag("--again") ? 0 : RESUME_MS));
  const { state, why, closed } = await crawl(pool, site, startedAt, maxPages);
  console.log(`${sourceId} ${state}: ${why}. ${closed} rooms closed`);
  if (state === "paused") process.exitCode = 1;
  const expired = await deleteExpired(pool);
  if (expired.houses > 0) console.log(`${expired.houses} expired homes deleted`);
  console.log("Photos are read by the worker: pnpm worker:dev --once");
}

async function takeFeed(pool: Pool, sourceId: string, file: string): Promise<void> {
  const text = await readFile(file, "utf8");
  const result = await importFeed(pool, sourceId, text, { acceptDrop: hasFlag("--accept-drop") });
  for (const { row, why } of result.bad) console.log(`Row ${row} dropped: ${why}`);
  if (result.refused) {
    console.log(`Nothing was changed. ${result.refused}`);
    process.exitCode = 1;
    return;
  }
  console.log(`${result.rooms} rooms in ${result.houses} homes saved, ${result.closed} closed`);
}

async function main(): Promise<void> {
  const sourceId = flagValue("--source");
  const feed = flagValue("--feed");
  const maxPages = Number(flagValue("--max-pages") ?? DEFAULT_MAX_PAGES);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error("--max-pages needs a number");
  if (hasFlag("--register-sources")) {
    await withLocalPool(registerSources);
    console.log(`${SOURCES.length} sources registered. None was switched on.`);
    return;
  }
  if (hasFlag("--register-sample-site")) {
    await withLocalPool(registerSampleSite);
    console.log("The sample site is on. Start it with: node worker/sample-site/serve.ts");
    return;
  }
  if (!sourceId) throw new Error(USAGE);
  if (!feed && !siteById(sourceId)?.fullList) {
    throw new Error(`${sourceId} has no full list to read`);
  }
  await withLocalPool(async (pool) => {
    // Saving a home that opened adds a job in the same transaction.
    await prepareQueue(pool);
    if (feed) await takeFeed(pool, sourceId, feed);
    else await crawlByHand(pool, sourceId, maxPages);
  });
}

runIfMain(import.meta.url, main);
