// pnpm load:homes [--users 200] [--rate 0.2] [--turns 100] [--only alone|rate|burst] [--houses 20000]
//   [--model-ms 3000] [--port 4583]
// Many home-search turns at once against the real API, with a stand-in for the model, so nothing is
// spent. DATABASE_URL must be a local database whose name ends in _test and which already has the
// areas and stations (docs/homes-runbook.md says how to make one). It is filled with invented homes.
// Three parts. One at a time: each person's first message reaches an instance that has never seen
// their conversation nor what was on their page, the second one that has. At a rate: messages from
// open pages, arriving as fast as one instance is meant to take them; the time limit is judged on
// this. All at once: some are told to come back, but nothing may break.
// --logs shows the API's own errors.
import { execFile, fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { loadavg } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { Pool } from "pg";

import { importApiModule } from "../eval/api-modules.js";
import { repoPath } from "../eval/repo.js";
import { parseFlagValue, runIfMain } from "../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../lib/db.js";
import { quantile } from "../lib/stats.js";
import { databaseNameFrom } from "../test-support/database-url.js";
import { createRandom } from "./sample/random.js";

const SERVER_FLAG = "--as-api";
const SETUP = "SETUP";
const TURN_P95_LIMIT_MS = 500;
const ALONE_TURNS = 8;
// Turns a second.
const INSTANCE_RATE = 0.2;
// More people than the API keeps conversations in memory for, so each is read back; and enough of
// them for the slowest twentieth to mean something.
const RATE_TURNS = 100;
const REFUSED = "BUSY";
const SETUP_AT_ONCE = 10;

interface ServerStats {
  peakRssMb: number;
  cpuSeconds: number;
  loopP99Ms: number;
  loopMaxMs: number;
  stallsOver100Ms: number;
  peakPoolSize: number;
  peakPoolWaiting: number;
}

// ---- The API, in a process of its own so that its memory and event loop are its own ----

async function serveApi(): Promise<void> {
  const { loadConfig } = await importApiModule<{ loadConfig: () => never }>("config.ts");
  const { createDatabasePools } = await importApiModule<{
    createDatabasePools: (config: never) => { pool: Pool };
  }>("database-pools.ts");
  const { reloadGraph } = await importApiModule<{ reloadGraph: (pool: Pool) => Promise<never> }>(
    "domain/transit/loader.ts",
  );
  const { buildApp } = await importApiModule<{
    buildApp: (deps: object) => { listen(o: object): Promise<string>; close(): Promise<void> };
  }>("application.ts");

  const config = loadConfig();
  const { pool } = createDatabasePools(config);
  const graphs = await reloadGraph(pool);
  const app = buildApp({ config, pool, graphs });
  await app.listen({ port: Number(process.env["PORT"]), host: "127.0.0.1" });

  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  let stalls = 0;
  let peakPoolSize = 0;
  let peakPoolWaiting = 0;
  let last = performance.now();
  let cpu = process.cpuUsage();
  setInterval(() => {
    const now = performance.now();
    if (now - last > 120) stalls++;
    last = now;
    peakPoolSize = Math.max(peakPoolSize, pool.totalCount);
    peakPoolWaiting = Math.max(peakPoolWaiting, pool.waitingCount);
  }, 20);

  // "mark" starts a new measuring window; "stats" reports the one that is open.
  process.on("message", (message) => {
    if (message === "stop") {
      void app
        .close()
        .then(() => pool.end())
        .then(() => process.exit(0));
      return;
    }
    if (message === "stats") {
      const used = process.cpuUsage(cpu);
      const stats: ServerStats = {
        peakRssMb: process.resourceUsage().maxRSS / 1024,
        cpuSeconds: (used.user + used.system) / 1e6,
        loopP99Ms: loop.percentile(99) / 1e6,
        loopMaxMs: loop.max / 1e6,
        stallsOver100Ms: stalls,
        peakPoolSize,
        peakPoolWaiting,
      };
      process.send?.(stats);
      return;
    }
    loop.reset();
    stalls = 0;
    peakPoolSize = 0;
    peakPoolWaiting = 0;
    last = performance.now();
    cpu = process.cpuUsage();
  });
  process.send?.("ready");
}

// ---- The stand-in model: stores a new budget, then answers ----

interface ChatRequest {
  messages: { role: string; content: string | null }[];
}

function profileCall(said: string, call: number): object {
  const setup = {
    anchors: [{ label: "work", place: "Shinjuku" }],
    budget: { value: 130_000, firm: true },
    home: { types: ["share_house", "apartment"] },
  };
  return said.includes(SETUP) ? setup : { budget: { value: 90_000 + (call % 50) * 1000 } };
}

function standInModel(delayMs: number): Server {
  let calls = 0;
  return createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const { messages } = JSON.parse(body) as ChatRequest;
      const last = messages.at(-1)!;
      const said = messages.filter((message) => message.role === "user").at(-1)?.content ?? "";
      const call = ++calls;
      const delta =
        last.role === "user"
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${String(call)}`,
                  function: {
                    name: "set_profile",
                    arguments: JSON.stringify(profileCall(said, call)),
                  },
                },
              ],
            }
          : { content: "I have updated your search. What matters most to you next?" };
      const chunks = [
        {
          choices: [{ delta, finish_reason: last.role === "user" ? "tool_calls" : "stop" }],
          usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: 40 },
        },
      ];
      setTimeout(() => {
        response.writeHead(200, { "content-type": "text/event-stream" });
        for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
        response.end("data: [DONE]\n\n");
      }, delayMs);
    });
  });
}

// ---- The people ----

interface Person {
  ip: string;
  sessionId: string;
}

interface Answer {
  ms: number;
  // Empty when the turn went through.
  error: string;
}

const ipOf = (n: number): string => `10.0.${String(Math.floor(n / 250))}.${String((n % 250) + 1)}`;

async function post(api: string, path: string, ip: string, body: object): Promise<Response> {
  return fetch(`${api}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

async function newPerson(api: string, n: number): Promise<Person> {
  const ip = ipOf(n);
  const response = await post(api, "/v1/agent/session", ip, {});
  if (!response.ok) throw new Error(`A session was refused: HTTP ${String(response.status)}`);
  const { sessionId } = (await response.json()) as { sessionId: string };
  return { ip, sessionId };
}

async function openPage(api: string, { ip, sessionId }: Person): Promise<void> {
  const response = await fetch(`${api}/v1/agent/session/${sessionId}`, {
    headers: { "x-forwarded-for": ip },
  });
  if (!response.ok) throw new Error(`A page did not open: HTTP ${String(response.status)}`);
  await response.arrayBuffer();
}

async function turn(api: string, { ip, sessionId }: Person, message: string): Promise<Answer> {
  const start = performance.now();
  const done = (error: string): Answer => ({ ms: performance.now() - start, error });
  try {
    const response = await post(api, "/v1/agent/turn", ip, { sessionId, message });
    if (response.status === 503 && Number(response.headers.get("retry-after")) > 0) {
      const { error } = (await response.json()) as { error: { code: string } };
      return done(error.code);
    }
    if (!response.ok) return done(`HTTP ${String(response.status)}`);
    let text = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      text += decoder.decode(chunk, { stream: true });
    }
    const failed = /"type":"error","code":"([A-Z_]+)"/.exec(text);
    if (failed) return done(failed[1]!);
    if (/"type":"tool_result"[^\n]*"ok":false/.test(text)) return done("TOOL_FAILED");
    return done(text.includes('"type":"done"') ? "" : "NO_DONE");
  } catch (error) {
    return done((error as Error).message);
  }
}

async function inGroups<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>) {
  const out: R[] = [];
  for (let from = 0; from < items.length; from += size) {
    out.push(...(await Promise.all(items.slice(from, from + size).map(work))));
  }
  return out;
}

// ---- The inventory: the sample homes, copied until there are enough ----

async function columnsOf(pool: Pool, table: string): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND is_identity = 'NO'
     ORDER BY ordinal_position`,
    [table],
  );
  return rows.map((row) => row.column_name);
}

const sampleHouses = (pool: Pool): Promise<number> =>
  pool
    .query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.houses JOIN public.listing_sources s USING (source_id)
       WHERE s.kind = 'sample'`,
    )
    .then(({ rows }) => rows[0]!.count);

async function fillInventory(pool: Pool, wanted: number): Promise<void> {
  if ((await sampleHouses(pool)) >= wanted) return;
  await promisify(execFile)("pnpm", ["-s", "homes:seed-sample"], { cwd: repoPath(".") });
  const seeded = await sampleHouses(pool);
  const copies = Math.ceil(wanted / seeded) - 1;
  if (copies < 1) return;
  const houses = await columnsOf(pool, "houses");
  const rooms = await columnsOf(pool, "rooms");
  const picked = (columns: string[], from: string, change: Record<string, string>) =>
    columns.map((column) => change[column] ?? `${from}.${column}`).join(", ");
  await pool.query(
    `INSERT INTO public.houses (${houses.join(", ")})
     SELECT ${picked(houses, "h", { source_key: "h.source_key || '~' || n", duplicate_of: "NULL" })}
     FROM public.houses h JOIN public.listing_sources s USING (source_id),
       generate_series(1, $1::int) n
     WHERE s.kind = 'sample'`,
    [copies],
  );
  await pool.query(
    `INSERT INTO public.rooms (${rooms.join(", ")})
     SELECT ${picked(rooms, "r", { house_id: "c.house_id", twin_of: "NULL" })}
     FROM public.rooms r JOIN public.houses h USING (house_id)
     JOIN public.listing_sources s USING (source_id) CROSS JOIN generate_series(1, $1::int) n
     JOIN public.houses c ON c.source_id = h.source_id AND c.source_key = h.source_key || '~' || n
     WHERE s.kind = 'sample'`,
    [copies],
  );
  await pool.query("ANALYZE public.houses, public.rooms");
}

// ---- Measuring ----

function ask<T>(child: ChildProcess, message: string): Promise<T> {
  child.send(message);
  return once(child, "message").then(([reply]) => reply as T);
}

function watchConnections(pool: Pool): () => Promise<number> {
  let peak = 0;
  let stopped = false;
  const watching = (async () => {
    while (!stopped) {
      const { rows } = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid()`,
      );
      peak = Math.max(peak, rows[0]!.count);
      await sleep(250);
    }
  })();
  return async () => {
    stopped = true;
    await watching;
    return peak;
  };
}

const ms = (value: number): string => `${value.toFixed(0)} ms`;

interface Result {
  // The whole turn, model and all.
  turnMs: number;
  // Our own time: what is left of a turn after the two model calls.
  p95: number;
  // Told to come back, before anything was read or spent.
  refused: number;
  // Anything else that did not go through.
  broken: number;
  // Processor time.
  cpuMs: number;
}

function report(name: string, answers: readonly Answer[], modelMs: number): Omit<Result, "cpuMs"> {
  const times = answers.filter((answer) => answer.error === "").map((answer) => answer.ms);
  const own = times.map((time) => time - 2 * modelMs);
  console.log(`\n${name}: ${String(times.length)} of ${String(answers.length)} turns went through`);
  console.log(
    `  a turn          p50 ${ms(quantile(times, 0.5))}, p95 ${ms(quantile(times, 0.95))}`,
  );
  console.log(`  less the model  p50 ${ms(quantile(own, 0.5))}, p95 ${ms(quantile(own, 0.95))}`);
  const errors = new Map<string, number>();
  for (const { error } of answers) {
    if (error !== "") errors.set(error, (errors.get(error) ?? 0) + 1);
  }
  for (const [error, count] of errors) {
    console.log(
      `  ${error === REFUSED ? "told to come back" : `error ${error}`}: ${String(count)}`,
    );
  }
  const refused = errors.get(REFUSED) ?? 0;
  return {
    turnMs: quantile(times, 0.5),
    p95: quantile(own, 0.95),
    refused,
    broken: answers.length - times.length - refused,
  };
}

function reportServer(stats: ServerStats, connections: number): void {
  console.log(
    `  API memory peak ${stats.peakRssMb.toFixed(0)} MB, processor ${stats.cpuSeconds.toFixed(1)} s`,
  );
  console.log(
    `  event loop p99 ${ms(stats.loopP99Ms)}, worst ${ms(stats.loopMaxMs)}, stalls over 100 ms: ${String(stats.stallsOver100Ms)}`,
  );
  console.log(
    `  database connections peak ${String(connections)}; API pool ${String(stats.peakPoolSize)}, ` +
      `most queries waiting for one ${String(stats.peakPoolWaiting)}`,
  );
}

async function reportTools(pool: Pool, since: Date): Promise<void> {
  const { rows } = await pool.query<{ name: string; calls: number; p50: number; p95: number }>(
    `SELECT t->>'name' AS name, count(*)::int AS calls,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY (t->>'ms')::float8) AS p50,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY (t->>'ms')::float8) AS p95
     FROM public.agent_events e, jsonb_array_elements(e.payload->'toolCalls') t
     WHERE e.kind = 'turn' AND e.created_at >= $1 GROUP BY 1 ORDER BY 1`,
    [since],
  );
  for (const row of rows) {
    console.log(
      `  tool ${row.name}: ${String(row.calls)} calls, p50 ${ms(row.p50)}, p95 ${ms(row.p95)}`,
    );
  }
}

const dbNow = async (pool: Pool): Promise<Date> =>
  (await pool.query<{ now: Date }>("SELECT now()")).rows[0]!.now;

async function measure(
  pool: Pool,
  child: ChildProcess,
  name: string,
  modelMs: number,
  work: () => Promise<Answer[]>,
): Promise<Result> {
  const since = await dbNow(pool);
  child.send("mark");
  const connections = watchConnections(pool);
  const started = performance.now();
  const answers = await work();
  const seconds = (performance.now() - started) / 1000;
  const stats = await ask<ServerStats>(child, "stats");
  const peak = await connections();
  const result = report(name, answers, modelMs);
  console.log(`  all done in ${seconds.toFixed(1)} s`);
  reportServer(stats, peak);
  // Turn records are written after `done`.
  await sleep(500);
  await reportTools(pool, since);
  return { ...result, cpuMs: (stats.cpuSeconds * 1000) / (answers.length - result.refused) };
}

// People don't wait for each other: the gaps are random, and the same ones every run.
async function arriving<T, R>(
  items: readonly T[],
  perSecond: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const random = createRandom(1);
  const started = performance.now();
  let at = 0;
  const answers: Promise<R>[] = [];
  for (const item of items) {
    at += (-Math.log(1 - random.next()) / perSecond) * 1000;
    await sleep(Math.max(0, started + at - performance.now()));
    answers.push(work(item));
  }
  return Promise.all(answers);
}

// How far one instance goes, and how many it takes for everybody at once.
function reportInstances({ turnMs, cpuMs }: Result, rate: number, users: number): void {
  const seconds = turnMs / 1000;
  const inTheAir = rate * seconds;
  console.log(
    `\nOne instance at ${String(rate)} turns a second: a turn lasts ${seconds.toFixed(1)} s, so ` +
      `${inTheAir.toFixed(1)} are in the air at once. A turn takes ${ms(cpuMs)} of processor, so ` +
      `it could not pass ${(1000 / cpuMs).toFixed(1)} a second.`,
  );
  console.log(
    `${String(users)} turns in the air at once are ${String(users)} / ${seconds.toFixed(1)} s = ` +
      `${(users / seconds).toFixed(0)} a second: ${String(Math.ceil(users / inTheAir))} instances ` +
      `at this rate, and ${String(Math.ceil(((users / seconds) * cpuMs) / 1000))} processors never ` +
      "idle at the very least.",
  );
}

// Everyone is already searching for a home, each with a budget and a chance of their own.
async function startSearching(pool: Pool, api: string, people: readonly Person[]): Promise<void> {
  const first = people[0]!;
  const { error } = await turn(api, first, SETUP);
  if (error !== "") throw new Error(`The setup turn failed: ${error}`);
  await sleep(500);
  await pool.query(
    `UPDATE public.agent_sessions t SET anchor_times = s.anchor_times, turns = s.turns,
       version = s.version + 1,
       state = jsonb_set(jsonb_set(s.state, '{seed}', to_jsonb(p.n::int)),
         '{profile,budget,value}', to_jsonb(80000 + 1000 * (p.n * 7 % 60)::int))
     FROM public.agent_sessions s, unnest($2::uuid[]) WITH ORDINALITY p (id, n)
     WHERE s.id = $1::uuid AND t.id = p.id AND t.id <> s.id`,
    [first.sessionId, people.map((person) => person.sessionId)],
  );
}

function flag(name: string, fallback: number): number {
  return Number(parseFlagValue(process.argv.slice(2), name) ?? fallback);
}

async function main(): Promise<void> {
  const url = assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  if (!databaseNameFrom(url)?.endsWith("_test")) {
    throw new Error("This fills the database with invented homes: its name must end in _test.");
  }
  const users = flag("--users", 200);
  const houses = flag("--houses", 20_000);
  const modelMs = flag("--model-ms", 3000);
  const port = flag("--port", 4583);
  const rate = flag("--rate", INSTANCE_RATE);
  const only = parseFlagValue(process.argv.slice(2), "--only");
  const does = (part: string): boolean => only === undefined || only === part;

  await withPool(async (pool) => {
    await fillInventory(pool, houses);
    const size = await pool.query<{ houses: number; rooms: number }>(
      `SELECT (SELECT count(*)::int FROM public.houses) AS houses,
         (SELECT count(*)::int FROM public.rooms) AS rooms`,
    );
    console.log(
      `${String(size.rows[0]!.houses)} houses, ${String(size.rows[0]!.rooms)} rooms; ` +
        `${String(users)} people; the model takes ${ms(modelMs)} a call, two calls a turn; ` +
        `machine load ${loadavg()[0]!.toFixed(1)}`,
    );
    const model = standInModel(modelMs).listen(0, "127.0.0.1");
    await once(model, "listening");
    const address = model.address();
    const modelPort = typeof address === "object" && address ? address.port : 0;

    // Built by hand: nothing from .env reaches the API, so no real key and no other database.
    const child = fork(fileURLToPath(import.meta.url), [SERVER_FLAG], {
      env: {
        PATH: process.env["PATH"],
        NODE_OPTIONS: process.env["NODE_OPTIONS"],
        DATABASE_URL: url,
        DATABASE_POOL_MAX: process.env["DATABASE_POOL_MAX"],
        AGENT_TURNS_WORKING: process.env["AGENT_TURNS_WORKING"],
        AGENT_TURNS_OPEN: process.env["AGENT_TURNS_OPEN"],
        AGENT_TURN_WAIT_MS: process.env["AGENT_TURN_WAIT_MS"],
        NODE_ENV: "development",
        PORT: String(port),
        LOG_LEVEL: process.argv.includes("--logs") ? "error" : "silent",
        TRUST_PROXY: "true",
        HOMES_ENABLED: "1",
        HOMES_SAMPLE: "1",
        AGENT_MODEL_BASE_URL: `http://127.0.0.1:${String(modelPort)}/v1`,
        AGENT_MODEL_API_KEY: "stand-in",
        AGENT_MODEL: "stand-in",
      },
    });
    try {
      await once(child, "message");
      const api = `http://127.0.0.1:${String(port)}`;
      const counts = {
        alone: does("alone") ? ALONE_TURNS : 0,
        rate: does("rate") ? flag("--turns", RATE_TURNS) : 0,
        burst: does("burst") ? users : 0,
      };
      // The first session loads the areas, so it is made alone.
      const first = await newPerson(api, 0);
      const people = async (count: number, from: number): Promise<Person[]> =>
        inGroups(
          Array.from({ length: count }, (_, n) => from + n + 1),
          SETUP_AT_ONCE,
          (n) => newPerson(api, n),
        );
      const alone = await people(counts.alone, 0);
      const steady = await people(counts.rate, alone.length);
      const crowd = await people(counts.burst, alone.length + steady.length);
      await startSearching(pool, api, [first, ...alone, ...steady, ...crowd]);

      const say = (person: Person): Promise<Answer> => turn(api, person, "A little less, please.");
      const verdicts: [string, boolean, Result][] = [];
      const run = async (name: string, isJudged: boolean, work: () => Promise<Answer[]>) => {
        const result = await measure(pool, child, name, modelMs, work);
        verdicts.push([name, isJudged, result]);
        return result;
      };
      if (alone.length > 0) {
        await run("First messages, one at a time", false, () => inGroups(alone, 1, say));
        await run("Later messages, one at a time", false, () => inGroups(alone, 1, say));
      }
      if (steady.length > 0) {
        for (const person of steady) await openPage(api, person);
        const result = await run(`${String(rate)} turns a second`, true, () =>
          arriving(steady, rate, say),
        );
        reportInstances(result, rate, users);
      }
      if (crowd.length > 0) {
        await run(`${String(users)} turns at once`, false, () => Promise.all(crowd.map(say)));
      }
      console.log(
        `\nThe limit is ${ms(TURN_P95_LIMIT_MS)} of our own time at p95 and nobody told to come ` +
          "back, at the rate one instance is meant to take. With everybody at once, nothing may break.",
      );
      for (const [name, isJudged, { p95, refused, broken }] of verdicts) {
        const isOnTime = p95 < TURN_P95_LIMIT_MS && refused === 0;
        const passed = broken === 0 && (!isJudged || isOnTime);
        console.log(
          `${name}: ${passed ? "PASS" : "FAIL"} (${ms(p95)}${isJudged ? "" : ", time not judged"}, ` +
            `${String(refused)} told to come back, ` +
            `${String(broken)} broken)`,
        );
        if (!passed) process.exitCode = 1;
      }
    } finally {
      child.send("stop");
      model.close();
    }
  });
}

if (process.argv.includes(SERVER_FLAG)) await serveApi();
else runIfMain(import.meta.url, main);
