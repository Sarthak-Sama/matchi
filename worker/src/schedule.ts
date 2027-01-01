import { enqueue } from "@tokyo/shared/server";
import { parseCronItem, type CronItem, type ParsedCronItem, type Task } from "graphile-worker";
import type { Pool } from "pg";
import { z } from "zod";

import type { Job } from "./queue.js";

export const SCHEDULE_TASK = "run_schedule";

const SchedulePayload = z.object({ job: z.string() });
const MINUTE_MS = 60_000;
const LONGEST_CATCH_UP_MINUTES = 8 * 24 * 60;

// Invented homes must never be crawled. The one exception is the sample site, and only while its
// address is on this computer.
const SOURCES_SQL = `
  SELECT source_id FROM public.listing_sources
  WHERE enabled AND door = 'stored' AND (paused_until IS NULL OR paused_until <= now())
    AND (kind <> 'sample' OR (source_id = 'sample-site'
      AND url ~ '^http://(localhost|127\\.0\\.0\\.1)(:[0-9]+)?(/|$)'))
  ORDER BY source_id`;

export async function sourcesOnSchedule(db: Pool): Promise<string[]> {
  const { rows } = await db.query<{ source_id: string }>(SOURCES_SQL);
  return rows.map((row) => row.source_id);
}

function msSinceLastTime(item: ParsedCronItem, now: Date): number | null {
  const time = new Date(now);
  time.setUTCSeconds(0, 0);
  for (let i = 0; i < LONGEST_CATCH_UP_MINUTES; i++) {
    const matches = item.match({
      min: time.getUTCMinutes(),
      hour: time.getUTCHours(),
      date: time.getUTCDate(),
      month: time.getUTCMonth() + 1,
      dow: time.getUTCDay(),
    });
    if (matches) return now.getTime() - time.getTime();
    time.setTime(time.getTime() - MINUTE_MS);
  }
  return null;
}

// Looking back only as far as the latest missed time makes up one run, however long the worker
// was off. The extra minute covers the moment between this and the queue's own start.
function withCatchUp(item: CronItem, now: Date): ParsedCronItem {
  const since = msSinceLastTime(parseCronItem(item), now);
  if (since === null) return parseCronItem(item);
  return parseCronItem({
    ...item,
    options: { ...item.options, backfillPeriod: since + MINUTE_MS },
  });
}

export const cronItems = (jobs: Job[], now = new Date()): ParsedCronItem[] =>
  jobs.flatMap(({ name, schedule }) =>
    schedule
      ? withCatchUp(
          {
            task: SCHEDULE_TASK,
            identifier: name,
            match: schedule.cron,
            payload: { job: name },
            options: { jobKey: `schedule:${name}`, maxAttempts: 5 },
          },
          now,
        )
      : [],
  );

export const scheduleTask =
  (jobs: Job[], db: Pool): Task =>
  async (payload, { logger }) => {
    const { job: name } = SchedulePayload.parse(payload);
    const job = jobs.find((one) => one.name === name);
    if (!job?.schedule) return;
    const payloads = await job.schedule.payloads({ db, sourceIds: await sourcesOnSchedule(db) });
    for (const one of payloads) await enqueue(db, job, one);
    logger.info(`${name}: ${payloads.length} added`);
  };
