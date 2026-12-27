import type { HuntBrief, LookSite, LookStop } from "@tokyo/shared";
import {
  enqueue,
  HuntBriefSchema,
  liveLookJob,
  lookAtSites,
  planHunt,
  sitesToLookAt,
  type LookProgress,
  type LookResult,
} from "@tokyo/shared/server";
import type { Pool } from "pg";

import { defineJob } from "../queue.js";

const LONGEST_LOOK_MS = 6 * 60_000;

interface Look {
  brief: HuntBrief;
  // What earlier parts of this look read.
  sites: LookSite[];
}

async function start(db: Pool, lookId: string): Promise<Look | null> {
  const { rows } = await db.query<{ brief: unknown; sites: LookSite[]; wanted: boolean }>(
    `UPDATE public.live_looks
     SET state = CASE WHEN wanted_until > now() THEN 'reading' ELSE 'stopped' END, updated_at = now()
     WHERE look_id = $1 AND state IN ('waiting', 'reading')
     RETURNING brief, sites, wanted_until > now() AS wanted`,
    [lookId],
  );
  const row = rows[0];
  return row?.wanted ? { brief: HuntBriefSchema.parse(row.brief), sites: row.sites } : null;
}

async function isWanted(db: Pool, lookId: string): Promise<boolean> {
  const { rows } = await db.query<{ wanted: boolean }>(
    "SELECT wanted_until > now() AS wanted FROM public.live_looks WHERE look_id = $1",
    [lookId],
  );
  return rows[0]?.wanted ?? false;
}

async function namesOf(db: Pool, sourceIds: string[]): Promise<Map<string, string>> {
  const { rows } = await db.query<{ id: string; name: string }>(
    `SELECT source_id AS id, name FROM public.listing_sources WHERE source_id = ANY($1::text[])`,
    [sourceIds],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

// A page that failed earlier today is not tried again, so the first reason stays the true one.
function whyStopped(done: LookResult, earlier: LookSite | undefined): LookStop | null {
  if (done.stopped || done.pagesRead > 0) return done.stopped;
  return done.problem === "already_opened" ? (earlier?.stopped ?? done.problem) : done.problem;
}

// Reads the open sites for one search, for as long as a page that asked is open. source_pages
// remembers what was read, so running it again carries on.
export default defineJob({
  ...liveLookJob,
  run: async ({ lookId }, { db, signal, log }) => {
    await db.query("DELETE FROM public.live_looks WHERE updated_at < now() - interval '2 days'");
    const look = await start(db, lookId);
    if (!look) return;
    const plan = await planHunt(db, look.brief);
    const sites = await sitesToLookAt(db, plan);
    const names = await namesOf(
      db,
      sites.map((site) => site.id),
    );
    const before = new Map(look.sites.map((line) => [line.site, line]));
    const lines = new Map<string, LookSite>(
      sites.map(({ id }) => [
        id,
        {
          site: id,
          name: names.get(id) ?? id,
          pages: before.get(id)?.pages ?? 0,
          left: 0,
          rooms: before.get(id)?.rooms ?? 0,
          reading: true,
          stopped: null,
        },
      ]),
    );

    // One write at a time, so an older line never lands on a newer one.
    let saved = Promise.resolve();
    const save = (state: "waiting" | "reading" | "stopped" | "done"): Promise<void> => {
      const last = saved.catch(() => undefined);
      saved = last.then(async () => {
        await db.query(
          `UPDATE public.live_looks SET state = $2, sites = $3, updated_at = now()
           WHERE look_id = $1`,
          [lookId, state, JSON.stringify([...lines.values()])],
        );
      });
      return saved;
    };
    const note = (part: LookProgress, change: Partial<LookSite> = {}): void => {
      const line = lines.get(part.sourceId)!;
      const earlier = before.get(part.sourceId);
      lines.set(part.sourceId, {
        ...line,
        pages: Math.max(line.pages, part.pagesRead + (earlier?.pages ?? 0)),
        left: part.pagesLeft,
        rooms: Math.max(line.rooms, part.rooms + (earlier?.rooms ?? 0)),
        ...change,
      });
      save("reading").catch((error: unknown) => log(`progress not saved: ${String(error)}`));
    };

    await save("reading");
    const looks = await lookAtSites(db, sites, plan, {
      untilMs: Date.now() + LONGEST_LOOK_MS,
      keepGoing: async () => !signal.aborted && (await isWanted(db, lookId)),
      onProgress: (progress) => note(progress),
      onSiteDone: (done) =>
        note(done, { reading: false, stopped: whyStopped(done, before.get(done.sourceId)) }),
    });
    const pages = looks.reduce((sum, done) => sum + done.pagesRead, 0);
    const isCutShort = looks.some((done) => done.stopped === "not_wanted");
    if (isCutShort && signal.aborted && (await isWanted(db, lookId))) {
      await save("waiting");
      await enqueue(db, liveLookJob, { v: 1, lookId });
      log(`${pages} pages read; the rest waits for the next worker`);
      return;
    }
    await save(isCutShort ? "stopped" : "done");
    log(`${pages} pages read${isCutShort ? ", then nobody was waiting" : ""}`);
  },
});
