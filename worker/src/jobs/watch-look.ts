// The daily look at live sources for a "top 3" watch. Those sites are read for one person at a time
// and forgotten within a day, so no crawl finds what is new on them. It asks for the look an open
// page would ask for, and live-look.ts does the reading. Switched off unless both LIVE_LOOK_ENABLED
// and WATCH_LOOKS_ENABLED are 1.
import { setTimeout as sleep } from "node:timers/promises";

import {
  WATCH_KEEP_DAYS,
  type HomeSession,
  type HuntBrief,
  type LookView,
  type Profile,
} from "@tokyo/shared";
import { enqueue, liveAdverts } from "@tokyo/shared/server";
import type { Pool } from "pg";
import { z } from "zod";

import { chatRanking } from "../notify/chat-ranking.js";
import { recordNews } from "../notify/record.js";
import { defineJob, type Job } from "../queue.js";
import { apiModule } from "../rank.js";

const HOUR_MS = 60 * 60_000;
// The look stops by itself about 25 seconds after nobody asks for it.
const ASK_EVERY_MS = 8_000;
const LONGEST_LOOK_MS = 10 * 60_000;

const isOn = (env = process.env): boolean =>
  env.LIVE_LOOK_ENABLED === "1" && env.WATCH_LOOKS_ENABLED === "1";

// A full day apart, because a page read less than a day ago is not read again.
const DUE = `
  FROM public.watches w JOIN public.agent_sessions s ON s.id = w.session_id
  WHERE w.kind = 'top3' AND s.updated_at > now() - make_interval(days => $1)
    AND (w.looked_at IS NULL OR w.looked_at < now() - interval '1 day')
    AND EXISTS (SELECT 1 FROM public.listing_sources WHERE enabled AND door = 'live')`;

async function dueLooks(db: Pool): Promise<string[]> {
  if (!isOn()) return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT w.watch_id::text AS id ${DUE} ORDER BY w.looked_at NULLS FIRST`,
    [WATCH_KEEP_DAYS],
  );
  return rows.map((row) => row.id);
}

type AskForLook = (
  db: Pool,
  search: { brief: HuntBrief; ranking: HomeSession; readMore: boolean },
) => Promise<LookView>;

// False when the worker was asked to stop first.
async function lookFor(db: Pool, sessionId: string, signal: AbortSignal): Promise<boolean> {
  const [{ briefWithWards }, { look }] = await Promise.all([
    apiModule<{
      briefWithWards(
        db: Pool,
        profile: Profile,
        likedWards: readonly string[],
      ): Promise<{ brief: HuntBrief }>;
    }>("homes/doors"),
    apiModule<{ look: AskForLook }>("homes/look"),
  ]);
  const until = Date.now() + LONGEST_LOOK_MS;
  while (Date.now() < until) {
    // Asked anew each time: what was just read decides which homes are opened next.
    const chat = await chatRanking(db, sessionId);
    if (!chat) return true;
    const { brief } = await briefWithWards(db, chat.profile, chat.likedWards);
    const { state, pending } = await look(db, { brief, ranking: chat.ranking, readMore: false });
    if (state === "off" || (state === "done" && pending === 0)) return true;
    await sleep(ASK_EVERY_MS, null, { signal }).catch(() => undefined);
    if (signal.aborted) return false;
  }
  return true;
}

async function tellNew(
  db: Pool,
  watch: { watchId: string; sessionId: string; known: string[] },
): Promise<(string | null)[]> {
  const chat = await chatRanking(db, watch.sessionId);
  if (!chat) return [];
  const picks = chat.ranking.recommend().shortlist.flatMap((home) => home.roomIds);
  const adverts = await liveAdverts(
    db,
    picks.filter((id) => /^\d+$/.test(id)),
  );
  const openedAt = new Date().toISOString();
  const told: (string | null)[] = [];
  for (const { roomId, advert } of adverts) {
    if (watch.known.includes(advert)) continue;
    // The site does not say when it opened, so the advert itself is the key.
    const { sessionId, watchId } = watch;
    const news = { sessionId, watchId, kind: "top3", roomId, openedAt } as const;
    told.push(await recordNews(db, { ...news, dedupeKey: `advert:${advert}` }));
  }
  return told;
}

const Payload = z.object({ v: z.literal(1), watchId: z.string(), day: z.iso.date() });

const watchLook: Job<z.infer<typeof Payload>> = defineJob({
  name: "watch_look",
  payload: Payload,
  key: ({ watchId, day }) => `watch-look:${watchId}:${day}`,
  // One person's look at a time.
  queue: () => "watch-looks",
  priority: 5,
  retries: 2,
  schedule: {
    // From seven in the morning until seven in the evening in Tokyo. Often, because a watch falls
    // due a full day after its last look ended.
    cron: "*/15 22,23,0-9 * * *",
    payloads: async ({ db }) => {
      const day = new Date(Date.now() + 9 * HOUR_MS).toISOString().slice(0, 10);
      return (await dueLooks(db)).map((watchId) => ({ v: 1, watchId, day }));
    },
  },
  run: async (payload, { db, signal, log }) => {
    if (!isOn()) return;
    const { watchId } = payload;
    const { rows } = await db.query<{ sessionId: string; known: string[] }>(
      `SELECT w.session_id AS "sessionId", w.known_adverts AS known ${DUE} AND w.watch_id = $2`,
      [WATCH_KEEP_DAYS, watchId],
    );
    const watch = rows[0];
    if (!watch) return;
    if (!(await lookFor(db, watch.sessionId, signal))) {
      await enqueue(db, watchLook, payload);
      return;
    }
    const told = await tellNew(db, { watchId, ...watch });
    await db.query("UPDATE public.watches SET looked_at = now() WHERE watch_id = $1", [watchId]);
    log(`Looked for one watch: ${told.filter((channel) => channel !== null).length} new`);
  },
});

export default watchLook;
