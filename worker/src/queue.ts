import { readdir } from "node:fs/promises";

import type { JobSpec, Versioned } from "@tokyo/shared/server";
import { runMigrations, type Task } from "graphile-worker";
import type { Pool } from "pg";

/**
 * How to add a job: put one file in `worker/src/jobs/` whose default export is
 * a `defineJob({...})`. The worker finds it at start. There is no list to edit.
 *
 *   export default defineJob({
 *     name: "read_health",
 *     payload: z.object({ v: z.literal(1), sourceId: z.string() }),
 *     key: ({ sourceId }) => `health:${sourceId}`,
 *     retries: 2,
 *     run: async ({ sourceId }, { db }) => { ... },
 *   });
 *
 * A job the API or the shared code adds is named in `shared/src/server/jobs.ts`,
 * and its file here is `defineJob({ ...checkRoomJob, run })`.
 *
 * A job can run more than once: after an error, and again from the start when
 * the worker dies halfway. So it reads current rows before it acts, and doing
 * it twice must do no harm.
 */
export interface Job<P extends Versioned = Versioned> extends JobSpec<P> {
  /**
   * Adds these payloads at each time the pattern names, in UTC (Tokyo is nine
   * hours ahead). A time missed while the worker was off is made up once, at
   * the next start. A new schedule waits for its first time to come round.
   */
  schedule?: {
    cron: string;
    payloads(due: ScheduleContext): Promise<P[]> | P[];
  };
  run(payload: P, context: JobContext): Promise<void>;
}

export interface JobContext {
  db: Pool;
  /**
   * Fires when the worker is asked to stop. Short jobs can ignore it and will be
   * left to finish. A job longer than four minutes must stop soon after it: save
   * what is done, `enqueue` itself again to carry on later, and return. No job
   * may run for four hours, because the queue then takes it for dead.
   */
  signal: AbortSignal;
  log(message: string): void;
}

export interface ScheduleContext {
  db: Pool;
  /** The only sources a schedule may read. Sample sources are already left out. */
  sourceIds: string[];
}

export const defineJob = <P extends Versioned>(job: Job<P>): Job<P> => job;

const JOBS_FOLDER = new URL("./jobs/", import.meta.url);
const isJobFile = (name: string): boolean =>
  /\.[jt]s$/.test(name) && !/\.(d|test)\.[jt]s$/.test(name);

const isJob = (value: unknown): value is Job =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  typeof value.name === "string" &&
  "run" in value &&
  typeof value.run === "function";

async function jobFiles(folder: URL): Promise<string[]> {
  try {
    return (await readdir(folder)).filter(isJobFile).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function loadJobs(folder = JOBS_FOLDER): Promise<Job[]> {
  const jobs = new Map<string, Job>();
  for (const file of await jobFiles(folder)) {
    const { default: job } = (await import(new URL(file, folder).href)) as { default?: unknown };
    if (!isJob(job)) throw new Error(`jobs/${file} must export a defineJob({...}) as its default`);
    if (jobs.has(job.name)) throw new Error(`Two files define the job ${job.name}`);
    jobs.set(job.name, job);
  }
  return [...jobs.values()];
}

export const taskFor =
  (job: Job, db: Pool, signal: AbortSignal): Task =>
  async (payload, { logger }) =>
    job.run(job.payload.parse(payload), {
      db,
      signal,
      log: (message) => logger.info(message),
    });

/** Creates or updates the queue's own tables, in the schema `graphile_worker`. */
export const prepareQueue = (pool: Pool): Promise<void> => runMigrations({ pgPool: pool });

/**
 * A killed worker leaves its jobs marked as running, and the queue would wait
 * four hours before trying them again. Call this only while holding the worker
 * lock, when nobody else can be running them.
 */
export async function freeDeadJobs(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ jobs: number; workers: string[] | null }>(
    `SELECT count(*)::int AS jobs, array_agg(DISTINCT locked_by) AS workers
     FROM graphile_worker.jobs WHERE locked_by IS NOT NULL`,
  );
  const { jobs, workers } = rows[0]!;
  if (jobs > 0) await pool.query("SELECT graphile_worker.force_unlock_workers($1)", [workers]);
  return jobs;
}

/** True while one of these jobs is running or could start now. A later retry does not count. */
export async function hasDueWork(pool: Pool, names: string[]): Promise<boolean> {
  const { rows } = await pool.query<{ due: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM graphile_worker.jobs WHERE task_identifier = ANY($1)
         AND (locked_at IS NOT NULL OR (attempts < max_attempts AND run_at <= now()))) AS due`,
    [names],
  );
  return rows[0]!.due;
}
