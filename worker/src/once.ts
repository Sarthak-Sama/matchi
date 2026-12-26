import { SITES, type Site } from "@tokyo/shared";
import {
  deleteExpired,
  liveLook,
  openPage,
  type LookOptions,
  type LookResult,
} from "@tokyo/shared/server";
import type { Pool } from "pg";

import { flagValue, hasFlag, runIfMain } from "./cli.js";
import { withLocalPool } from "./db.js";
import { registerSources, SOURCES } from "./sources.js";

const USAGE = `Usage:
  pnpm worker:once --register-sources
  pnpm worker:once --source <id> [--max-pages N] [--again]`;
const DEFAULT_MAX_PAGES = 5000;
// A crawl that was cut off carries on; after this long it starts afresh.
const RESUME_MS = 6 * 60 * 60 * 1000;
const MAX_SITEMAPS = 20;

const isSitemap = (url: string): boolean => /sitemap|\.xml(?:$|\?)/i.test(url);

function addressesIn(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map(
    (match) => match[1]!.replace(/&amp;/g, "&"),
  );
}

async function homesInSitemaps(pool: Pool, site: Site, start: string[]): Promise<string[]> {
  const queue = [...start];
  const homes = new Set<string>();
  for (let opened = 0; queue.length > 0 && opened < MAX_SITEMAPS; opened++) {
    const url = queue.shift()!;
    const page = await openPage(pool, site.id, url);
    if (!page.ok) throw new Error(`${url}: ${page.why}. ${page.detail}`);
    for (const address of addressesIn(page.body)) {
      if (isSitemap(address)) queue.push(address);
      else if (site.kindOf?.(address)) homes.add(address);
    }
  }
  return [...homes];
}

function report(label: string, look: LookResult): void {
  console.log(
    `${label}: ${look.pagesRead} pages read, ${look.pagesLeft} left, ${look.rooms} rooms ` +
      `(${look.free} free), ${look.rejected} rows dropped by the checks`,
  );
  if (look.stopped) console.log(`Stopped: ${look.stopped}. ${look.detail ?? ""}`);
}

async function crawl(pool: Pool, site: Site, maxPages: number, freshMs: number): Promise<void> {
  const start = site.fullList?.() ?? [];
  const options: LookOptions = {
    maxPages,
    freshMs,
    onProgress: ({ pagesRead, pagesLeft, rooms }) =>
      console.log(`  ${pagesRead} read, ${pagesLeft} to go, ${rooms} rooms so far`),
  };
  const homes = await homesInSitemaps(pool, site, start.filter(isSitemap));
  const lists = start.filter((url) => !isSitemap(url));
  let pagesLeft = maxPages;
  if (lists.length > 0) {
    const look = await liveLook(pool, site.id, lists, {
      ...options,
      page: "list",
      follow: ({ url, found }) => {
        const next = found > 0 ? site.nextPage?.(url) : null;
        return next ? [next] : [];
      },
    });
    report("Lists", look);
    if (look.stopped) return;
    pagesLeft -= look.pagesRead;
    homes.push(...look.cards.map((card) => card.url));
  }
  if (homes.length === 0) return;
  report(
    "Homes",
    await liveLook(pool, site.id, homes, { ...options, page: "home", maxPages: pagesLeft }),
  );
}

async function main(): Promise<void> {
  const sourceId = flagValue("--source");
  const maxPages = Number(flagValue("--max-pages") ?? DEFAULT_MAX_PAGES);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error("--max-pages needs a number");
  if (hasFlag("--register-sources")) {
    await withLocalPool(registerSources);
    console.log(`${SOURCES.length} sources registered. None was switched on.`);
    return;
  }
  if (!sourceId) throw new Error(USAGE);
  const site = SITES.find(({ id }) => id === sourceId);
  if (!site?.fullList) throw new Error(`${sourceId} has no full list to read`);
  await withLocalPool(async (pool) => {
    const { rows } = await pool.query<{ door: string }>(
      "SELECT door FROM public.listing_sources WHERE source_id = $1",
      [sourceId],
    );
    if (rows[0]?.door !== "stored") throw new Error(`${sourceId} may not be read in full`);
    await crawl(pool, site, maxPages, hasFlag("--again") ? 0 : RESUME_MS);
    const expired = await deleteExpired(pool);
    if (expired.houses > 0) console.log(`${expired.houses} expired homes deleted`);
  });
}

runIfMain(import.meta.url, main);
