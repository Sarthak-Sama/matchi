import { read as readPage } from "@tokyo/shared";
import {
  enqueue,
  liveLook,
  pageKey,
  type LookResult,
  type OpenOptions,
} from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { pagesRead, siteToCrawl } from "../changed.js";
import { defineJob } from "../queue.js";
import understandHouse from "./understand-house.js";

export interface HouseToFetch {
  sourceId: string;
  url: string;
  // When the crawl began. A page read since then is not opened again.
  startedAt: string;
}

const GONE = new Set([404, 410]);

// A look closes a home at once when its page is missing. A crawl first has to know that the whole
// site is not missing, so the look is told only that the page did not load.
function noticeGone(options: OpenOptions): { options: OpenOptions; isGone: () => boolean } {
  const through = options.fetch ?? fetch;
  let gone = false;
  const wrapped: typeof fetch = async (input, init) => {
    const response = await through(input, init);
    if (!GONE.has(response.status) || String(input).endsWith("/robots.txt")) return response;
    gone = true;
    await response.body?.cancel();
    return new Response(null, { status: 503 });
  };
  return { options: { ...options, fetch: wrapped }, isGone: () => gone };
}

// A missing page shows all of its no rooms. One that led to another page says nothing about its own.
async function noteEmpty(db: Pool, sourceId: string, url: string, isGone: boolean): Promise<void> {
  await db.query(
    `UPDATE public.source_pages SET rooms_found = 0, rooms_free = 0, rows_failed = 0, shows_all = $3
     WHERE source_id = $1 AND url = $2 AND rooms_found IS NULL`,
    [sourceId, url, isGone],
  );
}

/** Reads one home's page and saves it. Null when it was read already or the source is closed. */
export async function fetchHouse(
  db: Pool,
  { sourceId, url: address, startedAt }: HouseToFetch,
  options: OpenOptions = {},
): Promise<LookResult | null> {
  const site = await siteToCrawl(db, sourceId);
  if (!site) return null;
  const url = new URL(address).href;
  const done = await pagesRead(db, sourceId, new Date(startedAt));
  let look: LookResult | null = null;
  if (!done.some((page) => page.url === url)) {
    const notice = noticeGone(options);
    look = await liveLook(db, sourceId, [url], {
      ...notice.options,
      page: "home",
      freshMs: 0,
      read: (page, at) => readPage(page, at, site),
    });
    if (notice.isGone() || look.pagesRead > 0) {
      await noteEmpty(db, sourceId, url, notice.isGone());
    }
  }
  // Also after a page read before a crash, whose photos may never have been asked for.
  const { rows } = await db.query<{ id: string }>(
    `SELECT house_id::text AS id FROM public.houses
     WHERE house_id = ANY($1::bigint[]) OR (source_id = $2 AND source_key = $3)`,
    [look?.houseIds ?? [], sourceId, pageKey(url)],
  );
  for (const { id } of rows) await enqueue(db, understandHouse, { v: 1, houseId: id });
  return look;
}

export default defineJob({
  name: "fetch_house",
  payload: z.object({
    v: z.literal(1),
    sourceId: z.string(),
    url: z.url(),
    startedAt: z.iso.datetime(),
  }),
  key: ({ sourceId, url }) => `fetch:${sourceId}:${url}`,
  queue: ({ sourceId }) => `site:${sourceId}`,
  priority: 1,
  retries: 5,
  run: async (house, { db, log }) => {
    const look = await fetchHouse(db, house);
    if (look && look.rejected > 0) log(`${house.url}: ${look.rejected} rows dropped by the checks`);
    if (look?.stopped) log(`${house.url}: ${look.stopped}. ${look.detail ?? ""}`);
  },
});
