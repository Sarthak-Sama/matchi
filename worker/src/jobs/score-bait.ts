import type { Pool } from "pg";
import { z } from "zod";

import { defineJob } from "../queue.js";
import { scoreBait } from "../trust/bait.js";
import { untieLookalikes } from "../trust/dedupe.js";

const NEWS_SQL = `
  SELECT EXISTS (
    SELECT 1 FROM public.rooms r JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE r.bait_risk IS NULL AND s.enabled AND s.kind <> 'sample'
      AND (h.expires_at IS NULL OR h.expires_at > now())
  ) OR EXISTS (
    SELECT 1 FROM public.room_changes WHERE at > now() - interval '5 minutes'
  ) AS news`;

async function hasNews(db: Pool): Promise<boolean> {
  const { rows } = await db.query<{ news: boolean }>(NEWS_SQL);
  return rows[0]!.news;
}

// A flat found by a live look is kept for a day, so its risk can't wait for the night.
export default defineJob({
  name: "score_bait",
  payload: z.object({ v: z.literal(1) }),
  key: () => "score-bait",
  retries: 2,
  schedule: {
    cron: "*/2 * * * *",
    payloads: async ({ db }) => ((await hasNews(db)) ? [{ v: 1 }] : []),
  },
  run: async (_payload, { db, log }) => {
    const untied = await untieLookalikes(db);
    const { rooms, changed, flagged } = await scoreBait(db);
    log(`${rooms} rooms scored, ${changed} changed, ${flagged} may be bait, ${untied} untied`);
  },
});
