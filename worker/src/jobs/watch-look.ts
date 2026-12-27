// The daily look at live sources for a "top 3" watch. Those sites are read for one person at a time
// and forgotten within a day, so no crawl finds what is new on them. Switched off unless both
// LIVE_LOOK_ENABLED and WATCH_LOOKS_ENABLED are 1.
import {
  SITES,
  WATCH_KEEP_DAYS,
  briefFromProfile,
  type Destination,
  type Profile,
} from "@tokyo/shared";
import { liveAdverts, lookAtSite, planHunt, type HuntOptions } from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { chatRanking } from "../notify/chat-ranking.js";
import { recordNews } from "../notify/record.js";
import { defineJob } from "../queue.js";
import { apiModule } from "../rank.js";

const HOUR_MS = 60 * 60_000;
// Under the four minutes a job may take without watching for the stop signal. At one page every
// three seconds it stays below the 90 pages a site allows; the next day carries on.
const LONGEST_LOOK_MS = 3.5 * 60_000;

const isOn = (env = process.env): boolean =>
  env.LIVE_LOOK_ENABLED === "1" && env.WATCH_LOOKS_ENABLED === "1";

// One look a day for each watch, and only while somebody comes back to it.
const DUE = `
  FROM public.watches w JOIN public.agent_sessions s ON s.id = w.session_id
  WHERE w.kind = 'top3' AND s.updated_at > now() - make_interval(days => $1)
    AND (w.looked_at IS NULL OR w.looked_at < now() - interval '20 hours')
    AND EXISTS (SELECT 1 FROM public.listing_sources WHERE enabled AND door = 'live')`;

export async function dueLooks(db: Pool): Promise<string[]> {
  if (!isOn()) return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT w.watch_id::text AS id ${DUE} ORDER BY w.looked_at NULLS FIRST`,
    [WATCH_KEEP_DAYS],
  );
  return rows.map((row) => row.id);
}

async function lookFor(db: Pool, profile: Profile, options: HuntOptions): Promise<void> {
  const { resolveDestinations } = await apiModule<{
    resolveDestinations(db: Pool, profile: Profile): Promise<Record<string, Destination>>;
  }>("homes/doors");
  const plan = await planHunt(
    db,
    briefFromProfile(profile, await resolveDestinations(db, profile)),
  );
  // No station near enough for everyone means there is nothing to open.
  if (plan.brief.wards.length === 0) return;
  const { rows } = await db.query<{ id: string }>(
    "SELECT source_id AS id FROM public.listing_sources WHERE enabled AND door = 'live'",
  );
  const live = new Set(rows.map((row) => row.id));
  const sites = SITES.filter((site) => live.has(site.id));
  // Each site has its own pace and its own limits, which the look itself keeps.
  await Promise.all(sites.map((site) => lookAtSite(db, site, plan, options)));
}

export async function lookForWatch(
  db: Pool,
  watchId: string,
  options: HuntOptions = {},
  log: (message: string) => void = () => {},
): Promise<void> {
  if (!isOn()) return;
  const { rows } = await db.query<{ sessionId: string; known: string[] }>(
    `SELECT w.session_id AS "sessionId", w.known_adverts AS known ${DUE}
       AND w.watch_id = $2`,
    [WATCH_KEEP_DAYS, watchId],
  );
  const watch = rows[0];
  if (!watch) return;
  const { sessionId, known } = watch;
  const before = await chatRanking(db, sessionId);
  if (!before) return;
  await lookFor(db, before.profile, { untilMs: Date.now() + LONGEST_LOOK_MS, ...options });

  const after = await chatRanking(db, sessionId);
  if (!after) return;
  const picks = after.ranking.recommend().shortlist.flatMap((home) => home.roomIds);
  const adverts = await liveAdverts(
    db,
    picks.filter((id) => /^\d+$/.test(id)),
  );
  const openedAt = new Date().toISOString();
  for (const { roomId, advert } of adverts) {
    if (known.includes(advert)) continue;
    // The site does not say when it opened, so the advert itself is the key.
    const news = { sessionId, watchId, kind: "top3", roomId, openedAt } as const;
    const channel = await recordNews(db, { ...news, dedupeKey: `advert:${advert}` });
    if (channel) log(`An advert entered a top 3: ${channel}`);
  }
  await db.query("UPDATE public.watches SET looked_at = now() WHERE watch_id = $1", [watchId]);
}

export default defineJob({
  name: "watch_look",
  payload: z.object({ v: z.literal(1), watchId: z.string(), day: z.iso.date() }),
  key: ({ watchId, day }) => `watch-look:${watchId}:${day}`,
  // One person's look at a time.
  queue: () => "watch-looks",
  priority: 5,
  retries: 2,
  schedule: {
    // Seven in the morning in Tokyo.
    cron: "0 22 * * *",
    payloads: async ({ db }) => {
      const day = new Date(Date.now() + 9 * HOUR_MS).toISOString().slice(0, 10);
      return (await dueLooks(db)).map((watchId) => ({ v: 1, watchId, day }));
    },
  },
  run: ({ watchId }, { db, log }) => lookForWatch(db, watchId, {}, log),
});
