// Which homes a crawl opens, and what may be concluded from what it read.
import { siteById, type Site } from "@tokyo/shared";
import { liveLook, openPage, pageKey, type OpenOptions } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { sourcesOnSchedule } from "./schedule.js";

const HOUR_MS = 60 * 60 * 1000;
// A flat is read once a day, a share house at every crawl.
const FLAT_REST_MS = 20 * HOUR_MS;
// A date in a sitemap can be wrong, so no page rests on it for longer.
const TRUST_DATES_MS = 7 * 24 * HOUR_MS;
const MAX_SITEMAPS = 20;
const MAX_LIST_PAGES = 5000;

const MAX_FAILED_SHARE = 0.02;
// Below this, half the rooms going in one night is ordinary letting.
const MIN_ROOMS_TO_COMPARE = 8;

/** Too many rows the checks dropped, out of all that were read. */
export const tooManyFailed = (failed: number, passed: number): boolean =>
  failed > (failed + passed) * MAX_FAILED_SHARE;

/** Half or more of the rooms known before are no longer found. */
export const hasCollapsed = (missing: number, found: number): boolean =>
  missing + found >= MIN_ROOMS_TO_COMPARE && missing * 2 >= missing + found;

/** Null when the source may not be crawled now: off, paused, looked up live only, or a sample. */
export async function siteToCrawl(db: Pool, sourceId: string): Promise<Site | null> {
  return (await sourcesOnSchedule(db)).includes(sourceId) ? siteById(sourceId) : null;
}

export interface ListedHome {
  url: string;
  changedAt: Date | null;
}

function dateIn(entry: string): Date | null {
  const text = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i.exec(entry)?.[1];
  if (!text) return null;
  // A bare date may mean any moment of that day, anywhere.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T23:59:59-12:00` : text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function entriesIn(xml: string): (ListedHome & { isSitemap: boolean })[] {
  return [...xml.matchAll(/<(url|sitemap)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].flatMap((match) => {
    const loc = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/i.exec(match[2]!);
    if (!loc) return [];
    const url = loc[1]!.replace(/&amp;/g, "&");
    const isSitemap = match[1]!.toLowerCase() === "sitemap";
    return [{ url, changedAt: dateIn(match[2]!), isSitemap }];
  });
}

async function homesInSitemaps(
  db: Pool,
  site: Site,
  start: readonly string[],
  options: OpenOptions,
): Promise<ListedHome[]> {
  const queue = [...start];
  const homes: ListedHome[] = [];
  for (let opened = 0; queue.length > 0; opened++) {
    // Reading only some of them would make the other homes look gone.
    if (opened === MAX_SITEMAPS) throw new Error(`${site.id} has over ${MAX_SITEMAPS} sitemaps`);
    const url = queue.shift()!;
    const page = await openPage(db, site.id, url, options);
    if (!page.ok) throw new Error(`${url}: ${page.why}. ${page.detail}`);
    for (const { isSitemap, ...home } of entriesIn(page.body)) {
      if (isSitemap) queue.push(home.url);
      else if (site.kindOf?.(home.url)) homes.push(home);
    }
  }
  return homes;
}

async function homesOnLists(
  db: Pool,
  site: Site,
  lists: string[],
  options: OpenOptions,
): Promise<ListedHome[]> {
  if (lists.length === 0) return [];
  const look = await liveLook(db, site.id, lists, {
    ...options,
    page: "list",
    freshMs: 0,
    maxPages: MAX_LIST_PAGES,
    follow: ({ url, found }) => {
      const next = found > 0 ? site.nextPage?.(url) : null;
      return next ? [next] : [];
    },
  });
  if (look.stopped) throw new Error(`${site.id}: ${look.stopped}. ${look.detail ?? ""}`);
  // Homes on a list that would not open are not gone. A page past the last one may be.
  if (look.problem && look.problem !== "gone") {
    throw new Error(`${site.id}: a list could not be opened: ${look.problem}`);
  }
  return look.cards.map(({ url }) => ({ url, changedAt: null }));
}

const isSitemapUrl = (url: string): boolean => /sitemap|\.xml(?:$|\?)/i.test(url);

export interface PageRead {
  url: string;
  readAt: Date;
  found: number;
  failed: number;
  showsAll: boolean;
}

/** Pages whose rooms were saved. One that was opened and never saved, by a worker that died, is not here. */
export async function pagesRead(db: Pool, sourceId: string, since: Date): Promise<PageRead[]> {
  const { rows } = await db.query<PageRead>(
    `SELECT url, read_at AS "readAt", rooms_found AS found, coalesce(rows_failed, 0) AS failed,
       coalesce(shows_all, false) AS "showsAll"
     FROM public.source_pages
     WHERE source_id = $1 AND read_at >= $2 AND rooms_found IS NOT NULL`,
    [sourceId, since],
  );
  return rows;
}

export interface CrawlPlan {
  // To open now, the ones left longest first.
  homes: string[];
  // Listed, but read recently enough.
  resting: string[];
  // Of those, the ones whose date says the page is still as it was read.
  unchanged: string[];
}

// By home, when the room on offer that went unseen for longest was last seen. Before the page was
// last read means that read was never judged, or was judged wrong, so it settles nothing.
async function oldestSeen(db: Pool, sourceId: string): Promise<Map<string, Date>> {
  const { rows } = await db.query<{ key: string; at: Date }>(
    `SELECT h.source_key AS key, min(r.last_seen_at) AS at
     FROM public.houses h JOIN public.rooms r USING (house_id)
     WHERE h.source_id = $1 AND r.status <> 'closed' GROUP BY h.source_key`,
    [sourceId],
  );
  return new Map(rows.map(({ key, at }) => [key, at]));
}

export async function planCrawl(
  db: Pool,
  site: Site,
  startedAt: Date,
  options: OpenOptions = {},
): Promise<CrawlPlan> {
  const start = site.fullList?.() ?? [];
  const sitemaps = start.filter(isSitemapUrl);
  const lists = start.filter((url) => !isSitemapUrl(url));
  const listed = new Map(
    [
      ...(await homesInSitemaps(db, site, sitemaps, options)),
      ...(await homesOnLists(db, site, lists, options)),
    ].map((home) => [new URL(home.url).href, home]),
  );
  const last = new Map((await pagesRead(db, site.id, new Date(0))).map((page) => [page.url, page]));
  const oldest = await oldestSeen(db, site.id);
  const plan: CrawlPlan = { homes: [], resting: [], unchanged: [] };
  for (const [url, { changedAt }] of listed) {
    const page = last.get(url);
    // Read earlier in this same crawl, before it was cut off.
    const isDone = page !== undefined && page.readAt >= startedAt;
    const age = page ? startedAt.getTime() - page.readAt.getTime() : Infinity;
    const isSettled =
      page !== undefined && !((oldest.get(pageKey(url)) ?? page.readAt) < page.readAt);
    const isUnchanged =
      isSettled &&
      site.datesItsList === true &&
      page.showsAll &&
      changedAt !== null &&
      changedAt < page.readAt &&
      age < TRUST_DATES_MS;
    const rests = isSettled && site.kindOf?.(url) !== "share_house" && age < FLAT_REST_MS;
    if (!isDone && isUnchanged) plan.unchanged.push(url);
    if (!isDone && (isUnchanged || rests)) plan.resting.push(url);
    else plan.homes.push(url);
  }
  const readAt = (url: string): number => last.get(url)?.readAt.getTime() ?? 0;
  plan.homes.sort((a, b) => readAt(a) - readAt(b));
  return plan;
}

/** The site says these pages are as they were read, so their rooms are still on offer today. */
export async function markStillListed(db: Pool, sourceId: string, urls: string[]): Promise<void> {
  if (urls.length === 0) return;
  await db.query(
    `UPDATE public.rooms r SET last_seen_at = greatest(r.last_seen_at, now())
     FROM public.houses h
     WHERE h.house_id = r.house_id AND h.source_id = $1 AND h.source_key = ANY($2)
       AND r.status <> 'closed'`,
    [sourceId, urls.map(pageKey)],
  );
}
