// pnpm eval:labels            mark 60 rooms worn, fine or fresh on a local page; stop and come back at any time
// pnpm eval:labels --score    how well Matchi agrees, on homes it has not seen, beside building age and a coin
// --rater <name> keeps somebody else's marks apart. Those are scored, and never teach Matchi.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname } from "node:path";

import { createRng } from "@tokyo/shared";
import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { evalPath, repoPath } from "../repo.js";

const ROOMS_TO_MARK = 60;
const FEWEST_TO_TEACH = 40;
const FEWEST_OF_TWO_KINDS = 8;
const RESAMPLES = 1000;
const DEFAULT_PORT = 4175;
const MAX_BODY_CHARS = 1000;
const LABELS = ["worn", "fine", "fresh"] as const;
type Label = (typeof LABELS)[number];

interface Answer {
  key: string;
  // Null when the person could not tell.
  label: Label | null;
  // The photo would not load, so another home takes its place.
  skipped: boolean;
}
// No name, address or link: homes from some sites may not be kept for more than a day.
interface Facts {
  source: string;
  type: string;
  yearBuilt: number | null;
  yearRenovated: number | null;
  numbers: string;
}
type Mark = Answer & Facts;
interface Room extends Facts {
  key: string;
  sourceName: string;
  url: string;
  photo: string;
}

function parseAnswer(text: string): Answer {
  const { key, label, skipped } = JSON.parse(text) as Record<string, unknown>;
  const known = LABELS.find((one) => one === label) ?? null;
  if (typeof key !== "string" || (label !== null && known === null)) {
    throw new Error("That answer could not be read");
  }
  return { key, label: known, skipped: skipped === true };
}

function readMarks(file: string): Map<string, Mark> {
  if (!existsSync(file)) return new Map();
  const marks = JSON.parse(readFileSync(file, "utf8")) as Mark[];
  return new Map(marks.map((mark) => [mark.key, mark]));
}

function writeMarks(file: string, marks: ReadonlyMap<string, Mark>): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify([...marks.values()]));
  renameSync(`${file}.tmp`, file);
}

// One photo of the inside for each building, so no room is ever judged by its neighbour.
const ROOMS_SQL = `
  SELECT DISTINCT ON (building) building, source, "sourceName", url, photo, type, "yearBuilt",
    "yearRenovated", numbers
  FROM (
    SELECT coalesce(nullif(h.name_ja, ''), h.source_id || ':' || h.source_key) AS building,
      h.source_id AS source, s.name AS "sourceName", h.url, p.url AS photo, p.room_type AS type,
      h.year_built AS "yearBuilt", h.year_renovated AS "yearRenovated",
      translate(encode(p.embedding, 'base64'), E'\\n', '') AS numbers
    FROM public.house_photos p JOIN public.houses h USING (house_id)
    JOIN public.listing_sources s USING (source_id)
    WHERE p.embedding IS NOT NULL AND p.room_type IN ('room', 'lounge', 'kitchen', 'bath')
      AND h.duplicate_of IS NULL AND (h.expires_at IS NULL OR h.expires_at > now())
      AND s.kind <> 'sample' AND s.photo_display <> 'none') x
  ORDER BY building, md5(photo)`;

const hashOf = (text: string): string => createHash("sha1").update(text).digest("hex").slice(0, 16);

// Every site in turn, in an order that says nothing about the rooms.
async function roomsToMark(pool: Pool): Promise<Room[]> {
  const { rows } = await pool.query<Omit<Room, "key"> & { building: string }>(ROOMS_SQL);
  const rooms = rows
    .map(({ building, ...room }) => ({ ...room, key: hashOf(building) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const turn = new Map<string, number>();
  return rooms
    .map((room) => {
      const at = turn.get(room.source) ?? 0;
      turn.set(room.source, at + 1);
      return { room, at };
    })
    .sort((a, b) => a.at - b.at)
    .map(({ room }) => room);
}

// ---- The score

interface Photo {
  type: string;
  embedding: Float32Array;
}
interface Labelled extends Photo {
  label: Label;
  source: string;
  yearBuilt: number | null;
  yearRenovated: number | null;
}
interface Model {
  id: string;
  sd: number;
}
interface WorkerModules {
  floatsFrom(bytes: Buffer): Float32Array;
  meanOf(vectors: readonly Float32Array[]): Float32Array;
  EMBEDDING_MODEL: string;
  startModel(): Promise<Model>;
  teachCondition(
    start: Model,
    marks: readonly Labelled[],
    usual: Readonly<Record<string, Float32Array>>,
  ): Model;
  photoCondition(model: Model, photo: Photo): number;
  homeCondition(model: Model, photos: readonly Photo[], home: Labelled): { mean: number } | null;
  useConditionModel(pool: Pool, model: Model, marks: number): Promise<void>;
  rateCondition(pool: Pool, roomIds: null): Promise<void>;
}

// Scripts must not depend on the worker; a static import would leave this package's rootDir.
async function workerModules(): Promise<WorkerModules> {
  const parts: object[] = await Promise.all(
    ["embed", "condition"].map(
      (file) =>
        import(/* @vite-ignore */ repoPath(`worker/src/understand/${file}.ts`)) as Promise<object>,
    ),
  );
  return Object.assign({}, ...parts) as WorkerModules;
}

// The average photo of each kind of room, over every photo read so far.
async function usualPhotos(
  pool: Pool,
  worker: WorkerModules,
): Promise<Record<string, Float32Array>> {
  const { rows } = await pool.query<{ type: string; embedding: Buffer }>(
    `SELECT room_type AS type, embedding FROM public.house_photos
     WHERE embedding IS NOT NULL AND embedding_model = $1 ORDER BY photo_id DESC LIMIT 5000`,
    [worker.EMBEDDING_MODEL],
  );
  return Object.fromEntries(
    [...new Set(rows.map((row) => row.type))].map((type) => [
      type,
      worker.meanOf(
        rows.filter((row) => row.type === type).map((row) => worker.floatsFrom(row.embedding)),
      ),
    ]),
  );
}

// Two homes the person told apart, the better kept one first.
type Pair = readonly [better: number, worse: number];
// 1 when the better home came first, 0.5 for a tie, null when it cannot be told.
type Win = number | null;

function pairsOf(homes: readonly Labelled[]): Pair[] {
  const rank = homes.map((home) => LABELS.indexOf(home.label));
  return homes.flatMap((_, a) =>
    homes.flatMap((__, b): Pair[] => (rank[a]! > rank[b]! ? [[a, b]] : [])),
  );
}

const compare = (better: number, worse: number): number => (Math.sign(better - worse) + 1) / 2;

function winsBy(pairs: readonly Pair[], values: readonly (number | null)[]): Win[] {
  return pairs.map(([a, b]) => {
    const [better, worse] = [values[a]!, values[b]!];
    return better === null || worse === null ? null : compare(better, worse);
  });
}

// Each pair is judged by a model taught on the other homes only.
function winsTaught(
  worker: WorkerModules,
  start: Model,
  homes: readonly Labelled[],
  usual: Record<string, Float32Array>,
  pairs: readonly Pair[],
): Win[] {
  return pairs.map(([a, b]) => {
    const others = homes.filter((_, i) => i !== a && i !== b);
    const model = worker.teachCondition(start, others, usual);
    return compare(
      worker.photoCondition(model, homes[a]!),
      worker.photoCondition(model, homes[b]!),
    );
  });
}

interface Range {
  share: number;
  low: number;
  high: number;
}

// Homes are drawn again, not pairs, because one odd home sits in many pairs. With `less`, how far
// ahead of it `wins` is, over the pairs both can judge.
function rangeOf(
  homes: number,
  pairs: readonly Pair[],
  wins: readonly Win[],
  less: readonly Win[] | null = null,
): Range | null {
  const known = pairs.flatMap(([a, b], i) => {
    const other = less ? less[i]! : 0;
    return wins[i] === null || other === null ? [] : [{ a, b, win: wins[i]! - other }];
  });
  if (known.length === 0) return null;
  const rng = createRng(60);
  const shares: number[] = [];
  for (let n = 0; n < RESAMPLES; n++) {
    const times = new Uint16Array(homes);
    for (let i = 0; i < homes; i++) times[rng.int(homes)]!++;
    let won = 0;
    let all = 0;
    for (const { a, b, win } of known) {
      const weight = times[a]! * times[b]!;
      won += weight * win;
      all += weight;
    }
    if (all > 0) shares.push(won / all);
  }
  shares.sort((a, b) => a - b);
  return {
    share: known.reduce((sum, { win }) => sum + win, 0) / known.length,
    low: shares[Math.floor(shares.length * 0.05)]!,
    high: shares[Math.floor(shares.length * 0.95)]!,
  };
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;
const line = (label: string, value: string): string => `  ${label.padEnd(50)} ${value}`;
const rangeLine = (label: string, range: Range | null): string =>
  line(
    label,
    range
      ? `${percent(range.share)} (likely ${percent(range.low)} to ${percent(range.high)})`
      : "not enough homes",
  );

const isMarked = (mark: Mark): boolean => !mark.skipped;

async function scoreMarks({ pool, file, teaches }: Marking): Promise<string> {
  const worker = await workerModules();
  const homes = [...readMarks(file).values()].filter(isMarked).flatMap((mark): Labelled[] =>
    mark.label === null
      ? []
      : [
          {
            ...mark,
            label: mark.label,
            yearRenovated: mark.yearRenovated ?? null,
            embedding: worker.floatsFrom(Buffer.from(mark.numbers, "base64")),
          },
        ],
  );
  const counts = LABELS.map((label) => homes.filter((home) => home.label === label).length);
  const enough = counts.filter((count) => count >= FEWEST_OF_TWO_KINDS).length >= 2;
  const summary = `${homes.length} homes marked: ${counts.map((n, i) => `${n} ${LABELS[i]!}`).join(", ")}. One person's marks.`;
  if (!enough) {
    return `${summary}\nToo few to score: at least two of the three need ${FEWEST_OF_TWO_KINDS} homes each.`;
  }
  const pairs = pairsOf(homes);
  const start = await worker.startModel();
  const usual = await usualPhotos(pool, worker);
  const byYear = winsBy(
    pairs,
    homes.map((home) => home.yearBuilt),
  );
  const byStart = winsBy(
    pairs,
    homes.map((home) => worker.photoCondition(start, home)),
  );
  const byBoth = winsBy(
    pairs,
    homes.map((home) => worker.homeCondition(start, [home], home)!.mean),
  );
  const byTaught = winsTaught(worker, start, homes, usual, pairs);
  const range = (wins: readonly Win[], less: readonly Win[] | null = null): Range | null =>
    rangeOf(homes.length, pairs, wins, less);
  const [taught, untaught, year] = [range(byTaught), range(byStart), range(byYear)];
  const lines = [
    summary,
    "",
    "Of two homes you told apart, how often the better kept one came first:",
    line("A coin toss", "50%"),
    rangeLine("The building's year", year),
    rangeLine("Untaught start, from a description in words", untaught),
    rangeLine("Untaught start with the year, as ranking uses it", range(byBoth)),
    rangeLine("Taught by the marks, on homes it hadn't seen", taught),
    "",
    "Ahead of the building's year, on the same pairs:",
    rangeLine("Untaught start", range(byStart, byYear)),
    rangeLine("Taught by the marks", range(byTaught, byYear)),
    "",
  ];
  if (!teaches) return [...lines, "Somebody else's marks: nothing was changed."].join("\n");
  if (homes.length < FEWEST_TO_TEACH) {
    lines.push(`This is a first look. Matchi learns from ${FEWEST_TO_TEACH} homes or more.`);
    return lines.join("\n");
  }
  const passed =
    taught !== null &&
    taught.low > 0.5 &&
    taught.share >= (year?.share ?? 0) &&
    taught.share >= untaught!.share;
  if (!passed) {
    lines.push(
      "It is not clearly better than a coin, the year and the start, so nothing was changed.",
    );
    return lines.join("\n");
  }
  await worker.useConditionModel(pool, worker.teachCondition(start, homes, usual), homes.length);
  await worker.rateCondition(pool, null);
  lines.push("It passed. Matchi now uses what your marks taught, on every home it has photos of.");
  return lines.join("\n");
}

// ---- The page

const isLocal = (host: string | undefined): boolean =>
  /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? "");

// Blocks other sites open in the same browser from reading or writing marks.
function isLocalRequest({ headers }: IncomingMessage): boolean {
  return (
    isLocal(headers.host) &&
    (headers.origin === undefined || isLocal(headers.origin.replace(/^http:\/\//, "")))
  );
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > MAX_BODY_CHARS) throw new Error("Too much was sent");
  }
  return body;
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; img-src https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
};

interface Marking {
  pool: Pool;
  file: string;
  // Only the owner's own marks may change what Matchi uses.
  teaches: boolean;
  marks: Map<string, Mark>;
}

async function stateOf({ pool, marks }: Marking) {
  const done = [...marks.values()].filter(isMarked).length;
  const rooms = (await roomsToMark(pool)).filter((room) => !marks.has(room.key));
  const next = done < ROOMS_TO_MARK ? rooms[0] : undefined;
  return {
    done,
    needed: ROOMS_TO_MARK,
    available: done + rooms.length,
    room: next && {
      key: next.key,
      sourceName: next.sourceName,
      url: next.url,
      photo: next.photo,
      type: next.type,
    },
  };
}

async function saveMark(marking: Marking, body: string): Promise<void> {
  const answer = parseAnswer(body);
  const facts: Facts | undefined =
    marking.marks.get(answer.key) ??
    (await roomsToMark(marking.pool)).find(({ key }) => key === answer.key);
  if (!facts) throw new Error("That room has gone from the list. Reload the page.");
  const { source, type, yearBuilt, yearRenovated, numbers } = facts;
  marking.marks.set(answer.key, { ...answer, source, type, yearBuilt, yearRenovated, numbers });
  writeMarks(marking.file, marking.marks);
}

async function respond(marking: Marking, request: IncomingMessage, response: ServerResponse) {
  if (!isLocalRequest(request)) return void response.writeHead(403).end("This computer only");
  const json = (value: unknown): void =>
    void response
      .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(value));
  const route = `${request.method} ${request.url}`;
  if (route === "GET /") {
    const html = readFileSync(evalPath("homes/labels.html"), "utf8");
    return void response.writeHead(200, PAGE_HEADERS).end(html);
  }
  if (route === "GET /api/next") return json(await stateOf(marking));
  if (route === "POST /api/mark") {
    await saveMark(marking, await readBody(request));
    return json(await stateOf(marking));
  }
  if (route === "POST /api/score") return json({ text: await scoreMarks(marking) });
  response.writeHead(404).end("Not found");
}

async function main(argv: readonly string[]): Promise<void> {
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  const rater = parseFlagValue(argv, "--rater");
  if (rater !== undefined && !/^[\w-]{1,40}$/.test(rater)) {
    throw new Error("--rater takes letters, digits and dashes");
  }
  const file = repoPath(`data/private/condition-labels${rater ? `-${rater}` : ""}.json`);
  const port = Number(parseFlagValue(argv, "--port") ?? DEFAULT_PORT);
  await withPool(async (pool) => {
    const marking: Marking = { pool, file, teaches: !rater, marks: readMarks(file) };
    if (argv.includes("--score")) return console.log(await scoreMarks(marking));
    const { available, done } = await stateOf(marking);
    if (available === 0) {
      return console.log(
        "There are no real homes with photos of the inside yet. Run a search first (pnpm hunt --brief <file>).",
      );
    }
    const server = createServer((request, response) => {
      respond(marking, request, response).catch((error: unknown) =>
        response.writeHead(400).end(error instanceof Error ? error.message : "Something failed"),
      );
    });
    server.listen(port, "127.0.0.1", () =>
      console.log(
        `Open http://127.0.0.1:${port} in your browser. ${done} of ${ROOMS_TO_MARK} rooms are marked.\nEvery answer is saved at once. Press Ctrl-C here to stop.`,
      ),
    );
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
      server.once("error", (error) => {
        console.error(error.message);
        resolve(null);
      });
    });
    server.close();
    server.closeAllConnections();
  });
}

runIfMain(import.meta.url, () => main(process.argv.slice(2)), "message-only");
