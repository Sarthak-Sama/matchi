import { EventEmitter, once as nextEvent } from "node:events";
import { createServer, type Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { databaseSslFor, WORKER_LOCK } from "@tokyo/shared/server";
import { run } from "graphile-worker";
import { Client, type Pool } from "pg";

import { hasFlag, runIfMain } from "./cli.js";
import { createPool } from "./db.js";
import { screenLooks, type ScreenLooks } from "./look-at-screen.js";
import { freeDeadJobs, hasDueWork, loadJobs, prepareQueue, taskFor } from "./queue.js";
import { cronItems, SCHEDULE_TASK, scheduleTask } from "./schedule.js";

// Most of a job's time goes on waiting for a site, so more run at once than there are processors.
const JOBS_AT_ONCE = 8;
const LOCK_RETRY_MS = 2000;
const IDLE_CHECK_MS = 1000;
const DEFAULT_HEALTH_PORT = 8790;

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  if (databaseSslFor(url) !== false && process.env.WORKER_REMOTE_DATABASE !== "1") {
    throw new Error(
      "DATABASE_URL names a database that is not on this computer. " +
        "Set WORKER_REMOTE_DATABASE=1 if the worker should really run there",
    );
  }
  if (new URL(url).hostname.includes("-pooler")) {
    throw new Error("The worker needs the direct database address, not the pooled one");
  }
  return url;
}

function stopOnSignal(): AbortSignal {
  const stop = new AbortController();
  for (const name of ["SIGTERM", "SIGINT"] as const) {
    process.on(name, () => {
      if (stop.signal.aborted) process.exit(1);
      console.log(`${name}: finishing the running jobs. Send it again to quit at once`);
      stop.abort();
    });
  }
  return stop.signal;
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  sleep(ms, undefined, { signal }).catch(() => undefined);

// Postgres drops this lock when the connection dies, so a killed worker never keeps it.
async function takeLock(url: string, isOnce: boolean, stop: AbortSignal): Promise<Client | null> {
  const client = new Client({
    connectionString: url,
    ssl: databaseSslFor(url),
    keepAlive: true,
    query_timeout: 5000,
  });
  // Without the lock another worker may take over the jobs running here, so stop at once.
  client.on("error", (error) => {
    console.error(`Lost the worker lock: ${error.message}`);
    process.exit(1);
  });
  await client.connect();
  for (let tries = 0; !stop.aborted; tries++) {
    const { rows } = await client.query<{ taken: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS taken",
      [WORKER_LOCK],
    );
    if (rows[0]!.taken) return client;
    if (tries === 0) console.log("Another worker is running on this database");
    if (isOnce) break;
    await pause(LOCK_RETRY_MS, stop);
  }
  await client.end();
  return null;
}

async function isHealthy(lock: Client | null): Promise<boolean> {
  if (!lock) return false;
  try {
    await lock.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

async function serveHealth(
  isWorking: () => Promise<boolean>,
  screen: () => ScreenLooks | null,
): Promise<Server> {
  const server = createServer(async (request, response) => {
    if (request.url === "/look-at-screen") {
      const looks = screen();
      return void (looks ? await looks(request, response) : response.writeHead(503).end());
    }
    if (request.url !== "/health") return void response.writeHead(404).end();
    const ok = await isWorking();
    response.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok }));
  });
  server.listen(Number(process.env.WORKER_HEALTH_PORT ?? DEFAULT_HEALTH_PORT));
  await nextEvent(server, "listening");
  return server;
}

async function untilIdle(pool: Pool, names: string[], stop: AbortSignal): Promise<void> {
  while (!stop.aborted && (await hasDueWork(pool, names))) await pause(IDLE_CHECK_MS, stop);
}

async function work(pool: Pool, isOnce: boolean, stop: AbortSignal): Promise<void> {
  await prepareQueue(pool);
  const freed = await freeDeadJobs(pool);
  if (freed > 0) console.log(`${freed} jobs left by a worker that died will run again`);
  const jobs = await loadJobs();
  const taskList = {
    [SCHEDULE_TASK]: scheduleTask(jobs, pool),
    ...Object.fromEntries(jobs.map((job) => [job.name, taskFor(job, pool, stop)])),
  };
  const events = new EventEmitter();
  const missedRunsAdded = nextEvent(events, "cron:started");
  const runner = await run({
    pgPool: pool,
    taskList,
    parsedCronItems: cronItems(jobs),
    concurrency: JOBS_AT_ONCE,
    noHandleSignals: true,
    events,
  });
  const stopped = nextEvent(stop, "abort");
  if (isOnce) {
    await Promise.race([missedRunsAdded, stopped, runner.promise]);
    await Promise.race([untilIdle(pool, Object.keys(taskList), stop), runner.promise]);
  } else if (!stop.aborted) {
    await Promise.race([stopped, runner.promise]);
  }
  // Rejects when the queue has already stopped by itself; the promise below then says why.
  await runner.stop().catch(() => undefined);
  await runner.promise;
}

async function main(): Promise<void> {
  const isOnce = hasFlag("--once");
  const url = databaseUrl();
  const stop = stopOnSignal();
  let lock: Client | null = null;
  let screen: ScreenLooks | null = null;
  const health = isOnce
    ? null
    : await serveHealth(
        () => isHealthy(lock),
        () => screen,
      );
  try {
    lock = await takeLock(url, isOnce, stop);
    if (!lock) return;
    // Twice the jobs, so one that holds a transaction can still ask something else.
    const pool = createPool(url, JOBS_AT_ONCE * 2);
    screen = screenLooks(pool, process.env.WORKER_SECRET);
    try {
      await work(pool, isOnce, stop);
    } finally {
      await pool.end();
    }
  } finally {
    health?.close();
    await lock?.end();
  }
  console.log("Worker stopped");
}

runIfMain(import.meta.url, main);
