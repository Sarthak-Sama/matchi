// pnpm eval:marks            mark 60 homes on a local page; stop and come back at any time
// pnpm eval:marks --score    how well Matchi agrees with the marks, on homes it has not seen
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname } from "node:path";

import * as shared from "@tokyo/shared";
import type { Pool } from "pg";

import { measureReferencePhotos } from "../../homes/reference-photos.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { evalPath, repoPath } from "../repo.js";

const HOMES_TO_MARK = 60;
const PASS_SHARE = 0.75;
const MIN_OF_EACH = 8;
const SAME_RENT = 0.15;
const SHUFFLES = 20;
const RESAMPLES = 1000;
const DEFAULT_PORT = 4174;
const MAX_BODY_CHARS = 2000;
const MARKS_FILE = repoPath("data/private/marks.json");

interface Answer {
  key: string;
  // Null when the person could not tell.
  modern: boolean | null;
  character: boolean | null;
  // The photos would not load, so another home takes its place.
  skipped: boolean;
}
// No name, address or link: homes from some sites may not be kept for more than a day.
export interface Mark extends Answer {
  source: string;
  shareHouse: boolean;
  rentYen: number | null;
  yearBuilt: number | null;
  photos: { type: string; numbers: string }[];
}

function parseAnswer(text: string): Answer {
  const { key, modern, character, skipped } = JSON.parse(text) as Record<string, unknown>;
  const isMark = (value: unknown): value is boolean | null =>
    value === null || typeof value === "boolean";
  if (typeof key !== "string" || !isMark(modern) || !isMark(character)) {
    throw new Error("That answer could not be read");
  }
  return { key, modern, character, skipped: skipped === true };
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

interface HomeToMark {
  key: string;
  source: string;
  sourceName: string;
  url: string;
  shareHouse: boolean;
  rentYen: number | null;
  yearBuilt: number | null;
  // Only those the style score looks at, so the person and Matchi judge the same thing.
  photos: { url: string; type: string; numbers: string }[];
}

// One home for each building, so no home is ever judged by its neighbour.
const HOMES_SQL = `
  SELECT DISTINCT ON (coalesce(nullif(h.name_ja, ''), h.house_id::text))
    h.source_id AS source, s.name AS "sourceName", h.url, h.source_key AS "houseKey",
    CASE WHEN r.room_type = 'unit' THEN r.source_key END AS "roomKey",
    r.room_type <> 'unit' AS "shareHouse", r.rent_yen AS "rentYen", h.year_built AS "yearBuilt",
    x.photos
  FROM public.rooms r JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('url', p.url, 'type', p.room_type, 'numbers',
      translate(encode(p.embedding, 'base64'), E'\\n', '')) ORDER BY p.photo_id) AS photos
    FROM public.house_photos p
    WHERE p.house_id = h.house_id AND p.style IS NOT NULL
      AND p.room_id IS NOT DISTINCT FROM CASE WHEN r.room_type = 'unit' THEN r.room_id END) x
  WHERE x.photos IS NOT NULL AND r.twin_of IS NULL AND h.duplicate_of IS NULL
    AND (h.expires_at IS NULL OR h.expires_at > now())
    AND CASE WHEN $1 THEN s.kind = 'sample' ELSE s.kind <> 'sample' AND s.photo_display <> 'none' END
  ORDER BY coalesce(nullif(h.name_ja, ''), h.house_id::text), r.room_id`;

const hashOf = (...parts: (string | null)[]): string =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 16);

// Every site in turn, in an order that says nothing about the homes.
async function homesToMark(pool: Pool, standIn: boolean): Promise<HomeToMark[]> {
  const { rows } = await pool.query<
    Omit<HomeToMark, "key"> & { houseKey: string; roomKey: string | null }
  >(HOMES_SQL, [standIn]);
  const homes = rows
    .map(({ houseKey, roomKey, ...home }) => ({
      ...home,
      key: hashOf(home.source, houseKey, roomKey),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const turn = new Map<string, number>();
  return homes
    .map((home) => {
      const at = turn.get(home.source) ?? 0;
      turn.set(home.source, at + 1);
      return { home, at };
    })
    .sort((a, b) => a.at - b.at)
    .map(({ home }) => home);
}

// ---- The score

interface TaughtWord {
  direction: number[];
  mean: number;
  sd: number;
}
export type TeachWord = (
  examples: readonly (readonly number[])[],
  labels: readonly boolean[],
) => TaughtWord;

interface Space {
  words: string[];
}
interface WorkerModules {
  loadStyleSpace(pool: Pool): Promise<Space | null>;
  homeVector(
    space: Space,
    home: { shareHouse: boolean; photos: { type: string; embedding: Float32Array }[] },
  ): Float32Array | null;
  styleOf(space: Space, vector: Float32Array): number[];
  wordScoresOf(space: Space, vector: Float32Array): number[];
  withTaughtWord(space: Space, word: string, taught: readonly number[] | null): Space;
  useStyleSpace(pool: Pool, space: Space): Promise<Space>;
  contrastOf(word: unknown): Promise<Float32Array>;
  STYLE_WORDS: Record<string, unknown>;
  floatsFrom(bytes: Buffer): Float32Array;
  dot(a: ArrayLike<number>, b: ArrayLike<number>): number;
}

// Scripts must not depend on the worker; a static import would leave this package's rootDir.
async function workerModules(): Promise<WorkerModules> {
  const files = ["embed", "words", "style-space", "house-style"];
  const parts: object[] = await Promise.all(
    files.map(
      (file) =>
        import(/* @vite-ignore */ repoPath(`worker/src/understand/${file}.ts`)) as Promise<object>,
    ),
  );
  return Object.assign({}, ...parts) as WorkerModules;
}

interface Judged {
  label: boolean;
  source: string;
  style: number[];
  rentYen: number | null;
  yearBuilt: number | null;
  wordScore: number | null;
}
interface Pair {
  yes: number;
  no: number;
  // 1 when the right home is ahead, 0.5 for a tie.
  win: number;
}

const compare = (yes: number, no: number): number => (Math.sign(yes - no) + 1) / 2;
const shareWon = (pairs: readonly Pair[]): number | null =>
  pairs.length === 0 ? null : pairs.reduce((sum, pair) => sum + pair.win, 0) / pairs.length;

function pairsOf(
  homes: readonly Judged[],
  labels: readonly boolean[],
  win: (yes: number, no: number) => number | null,
): Pair[] {
  const all = [...homes.keys()];
  return all
    .filter((i) => labels[i])
    .flatMap((yes) =>
      all.flatMap((no) => {
        const won = labels[no] ? null : win(yes, no);
        return won === null ? [] : [{ yes, no, win: won }];
      }),
    );
}

const pairsBy = (homes: readonly Judged[], value: (home: Judged) => number | null): Pair[] =>
  pairsOf(
    homes,
    homes.map((home) => home.label),
    (yes, no) => {
      const [a, b] = [value(homes[yes]!), value(homes[no]!)];
      return a === null || b === null ? null : compare(a, b);
    },
  );

const along = (style: readonly number[], direction: readonly number[]): number =>
  style.reduce((sum, value, k) => sum + value * direction[k]!, 0);

// Every pair is judged by a score taught on the other homes only.
function pairsTaught(
  homes: readonly Judged[],
  labels: readonly boolean[],
  teach: TeachWord,
): Pair[] {
  return pairsOf(homes, labels, (yes, no) => {
    const others = [...homes.keys()].filter((i) => i !== yes && i !== no);
    const { direction } = teach(
      others.map((i) => homes[i]!.style),
      others.map((i) => labels[i]!),
    );
    return compare(along(homes[yes]!.style, direction), along(homes[no]!.style, direction));
  });
}

// Taught on the other sites only, so knowing a site's own look cannot help.
function pairsAcrossSites(homes: readonly Judged[], teach: TeachWord): Pair[] {
  return [...new Set(homes.map((home) => home.source))].flatMap((source) => {
    const others = homes.filter((home) => home.source !== source);
    const yes = others.filter((home) => home.label).length;
    if (Math.min(yes, others.length - yes) < MIN_OF_EACH) return [];
    const { direction } = teach(
      others.map((home) => home.style),
      others.map((home) => home.label),
    );
    const own = homes.filter((home) => home.source === source);
    return pairsBy(own, (home) => along(home.style, direction));
  });
}

function shuffled(labels: readonly boolean[], rng: ReturnType<typeof shared.createRng>): boolean[] {
  const out = [...labels];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// Homes are drawn again, not pairs, because one odd home sits in many pairs.
function likelyRange(homes: number, pairs: readonly Pair[]): [number, number] {
  const rng = shared.createRng(60);
  const shares: number[] = [];
  for (let n = 0; n < RESAMPLES; n++) {
    const times = new Uint16Array(homes);
    for (let i = 0; i < homes; i++) times[rng.int(homes)]!++;
    let won = 0;
    let all = 0;
    for (const { yes, no, win } of pairs) {
      const weight = times[yes]! * times[no]!;
      won += weight * win;
      all += weight;
    }
    if (all > 0) shares.push(won / all);
  }
  shares.sort((a, b) => a - b);
  return [shares[Math.floor(shares.length * 0.05)]!, shares[Math.floor(shares.length * 0.95)]!];
}

const percent = (share: number | null): string =>
  share === null ? "not enough homes" : `${Math.round(share * 100)}%`;
const line = (label: string, value: string): string => `  ${label.padEnd(47)} ${value}`;

function scoreLine(label: string, homes: readonly Judged[], pairs: readonly Pair[]): string {
  if (pairs.length === 0) return line(label, percent(null));
  const [low, high] = likelyRange(homes.length, pairs);
  return line(label, `${percent(shareWon(pairs))} (likely ${percent(low)} to ${percent(high)})`);
}

function sameRent(homes: readonly Judged[], pairs: readonly Pair[]): Pair[] {
  return pairs.filter(({ yes, no }) => {
    const [a, b] = [homes[yes]!.rentYen, homes[no]!.rentYen];
    return a !== null && b !== null && Math.abs(a - b) <= SAME_RENT * Math.min(a, b);
  });
}

export interface Verdict {
  lines: string[];
  // How often it was right on homes it had not seen. Null when there are too few marks.
  share: number | null;
}

const fewLine = (what: string, yes: number, no: number): string =>
  `${what}: too few to score. ${yes} homes one way and ${no} the other; ${MIN_OF_EACH} of each are needed.`;

function countOf(homes: readonly Judged[]): [number, number] {
  const yes = homes.filter((home) => home.label).length;
  return [yes, homes.length - yes];
}

export function scoreModern(homes: readonly Judged[]): Verdict {
  const [yes, no] = countOf(homes);
  if (Math.min(yes, no) < MIN_OF_EACH) return { lines: [fewLine("Modern", yes, no)], share: null };
  const pairs = pairsBy(homes, (home) => home.wordScore);
  const share = shareWon(pairs);
  return {
    share,
    lines: [
      `Modern: ${yes} homes you called modern, ${no} dated. How often the modern one came first:`,
      scoreLine("Matchi's photo score", homes, pairs),
      scoreLine("The same, between homes of similar rent", homes, sameRent(homes, pairs)),
      scoreLine(
        "Guessing from the building's year",
        homes,
        pairsBy(homes, (h) => h.yearBuilt),
      ),
    ],
  };
}

export function scoreCharacter(homes: readonly Judged[], teach: TeachWord): Verdict {
  const [yes, no] = countOf(homes);
  if (Math.min(yes, no) < MIN_OF_EACH) {
    return { lines: [fewLine("Has character", yes, no)], share: null };
  }
  const labels = homes.map((home) => home.label);
  const pairs = pairsTaught(homes, labels, teach);
  const rng = shared.createRng(7);
  let chance = 0;
  for (let n = 0; n < SHUFFLES; n++) {
    chance += shareWon(pairsTaught(homes, shuffled(labels, rng), teach))! / SHUFFLES;
  }
  return {
    share: shareWon(pairs),
    lines: [
      `Has character: ${yes} homes with character, ${no} plain. How often the right one came first:`,
      scoreLine("Taught by your marks, on homes it hadn't seen", homes, pairs),
      scoreLine("The same, between homes of similar rent", homes, sameRent(homes, pairs)),
      scoreLine("Taught on the other sites only", homes, pairsAcrossSites(homes, teach)),
      scoreLine(
        "From a description in words",
        homes,
        pairsBy(homes, (h) => h.wordScore),
      ),
      scoreLine(
        "Guessing from the building's year",
        homes,
        pairsBy(homes, (h) => h.yearBuilt),
      ),
      line("With your marks shuffled (should be near 50%)", percent(chance)),
    ],
  };
}

const isMarked = (mark: Mark): boolean => !mark.skipped;

async function scoreMarks(pool: Pool, file: string, standIn: boolean): Promise<string> {
  const marks = [...readMarks(file).values()].filter(isMarked);
  if (marks.length === 0) return "No homes are marked yet. Run pnpm eval:marks first.";
  const worker = await workerModules();
  const space = await worker.loadStyleSpace(pool);
  if (!space) return "Matchi has not read enough home photos yet to compare looks.";
  const described = await worker.contrastOf(worker.STYLE_WORDS.character);
  const modernAt = space.words.indexOf("modern");
  const judged = (word: "modern" | "character"): Judged[] =>
    marks.flatMap((mark) => {
      const label = mark[word];
      const vector = worker.homeVector(space, {
        shareHouse: mark.shareHouse,
        photos: mark.photos.map(({ type, numbers }) => ({
          type,
          embedding: worker.floatsFrom(Buffer.from(numbers, "base64")),
        })),
      });
      if (label === null || !vector) return [];
      const modern = modernAt < 0 ? null : worker.wordScoresOf(space, vector)[modernAt]!;
      return {
        label,
        source: mark.source,
        style: worker.styleOf(space, vector),
        rentYen: mark.rentYen,
        yearBuilt: mark.yearBuilt,
        wordScore: word === "modern" ? modern : worker.dot(described, vector),
      };
    });
  const lines = [`${marks.length} homes marked.`, "", ...scoreModern(judged("modern")).lines, ""];
  // Task 1.1 adds it to the shared package.
  const teach = (shared as { teachWord?: TeachWord }).teachWord;
  if (!teach) {
    return [
      ...lines,
      "Has character: this version of Matchi cannot learn from marks yet. Your marks are saved.",
    ].join("\n");
  }
  const homes = judged("character");
  const verdict = scoreCharacter(homes, teach);
  lines.push(...verdict.lines, "");
  const passed = verdict.share !== null && verdict.share >= PASS_SHARE;
  if (marks.length < HOMES_TO_MARK) {
    lines.push(`This is a first look. It counts once ${HOMES_TO_MARK} homes are marked.`);
    return lines.join("\n");
  }
  const taught = passed
    ? teach(
        homes.map((home) => home.style),
        homes.map((home) => home.label),
      ).direction
    : null;
  if (!standIn && (taught || space.words.includes("character"))) {
    await worker.useStyleSpace(pool, worker.withTaughtWord(space, "character", taught));
    // They are shown only with numbers in the space in use.
    lines.push(await measureReferencePhotos(pool));
  }
  lines.push(
    passed
      ? `It passed (${percent(PASS_SHARE)} is needed). "Cool" now means modern with character.`
      : `It did not reach ${percent(PASS_SHARE)}, so Matchi will say "modern" and never "cool".`,
  );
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
    "default-src 'none'; img-src https: http://127.0.0.1:* http://localhost:*; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
};

interface Marking {
  pool: Pool;
  file: string;
  standIn: boolean;
  marks: Map<string, Mark>;
}

async function stateOf({ pool, standIn, marks }: Marking) {
  const done = [...marks.values()].filter(isMarked).length;
  const homes = (await homesToMark(pool, standIn)).filter((home) => !marks.has(home.key));
  const next = done < HOMES_TO_MARK ? homes[0] : undefined;
  return {
    done,
    needed: HOMES_TO_MARK,
    available: done + homes.length,
    home: next && {
      key: next.key,
      sourceName: next.sourceName,
      url: next.url,
      photos: next.photos.map(({ url, type }) => ({ url, type })),
    },
  };
}

async function saveMark(marking: Marking, body: string): Promise<void> {
  const answer = parseAnswer(body);
  const before = marking.marks.get(answer.key);
  const home = before
    ? null
    : (await homesToMark(marking.pool, marking.standIn)).find(({ key }) => key === answer.key);
  if (!before && !home) throw new Error("That home has gone from the list. Reload the page.");
  const facts = before ?? {
    source: home!.source,
    shareHouse: home!.shareHouse,
    rentYen: home!.rentYen,
    yearBuilt: home!.yearBuilt,
    photos: home!.photos.map(({ type, numbers }) => ({ type, numbers })),
  };
  marking.marks.set(answer.key, { ...facts, ...answer });
  writeMarks(marking.file, marking.marks);
}

async function answer(marking: Marking, request: IncomingMessage, response: ServerResponse) {
  if (!isLocalRequest(request)) return void response.writeHead(403).end("This computer only");
  const json = (value: unknown): void =>
    void response
      .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(value));
  const route = `${request.method} ${request.url}`;
  if (route === "GET /") {
    const html = readFileSync(evalPath("homes/marks.html"), "utf8");
    return void response.writeHead(200, PAGE_HEADERS).end(html);
  }
  if (route === "GET /api/next") return json(await stateOf(marking));
  if (route === "POST /api/mark") {
    await saveMark(marking, await readBody(request));
    return json(await stateOf(marking));
  }
  if (route === "POST /api/score") {
    return json({ text: await scoreMarks(marking.pool, marking.file, marking.standIn) });
  }
  response.writeHead(404).end("Not found");
}

function shortfall(available: number): string {
  if (available === 0) {
    return "There are no real homes with photos of the inside yet. Run a search first (pnpm hunt --brief <file>), then come back.";
  }
  return `Only ${available} real homes with photos are ready; ${HOMES_TO_MARK} are needed. You can start with these, and more appear after the next search.`;
}

async function main(argv: readonly string[]): Promise<void> {
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  // For trying the page on invented homes from a stand-in site. Its marks never teach Matchi.
  const standIn = argv.includes("--stand-in");
  const file = standIn ? repoPath("data/private/marks-stand-in.json") : MARKS_FILE;
  const port = Number(parseFlagValue(argv, "--port") ?? DEFAULT_PORT);
  await withPool(async (pool) => {
    if (argv.includes("--score")) return console.log(await scoreMarks(pool, file, standIn));
    const marking: Marking = { pool, file, standIn, marks: readMarks(file) };
    const { available, done } = await stateOf(marking);
    if (available < HOMES_TO_MARK) console.log(shortfall(available));
    if (available === 0) return;
    const server = createServer((request, response) => {
      answer(marking, request, response).catch((error: unknown) =>
        response.writeHead(400).end(error instanceof Error ? error.message : "Something failed"),
      );
    });
    server.listen(port, "127.0.0.1", () =>
      console.log(
        `Open http://127.0.0.1:${port} in your browser. ${done} of ${HOMES_TO_MARK} homes are marked.\nEvery answer is saved at once. Press Ctrl-C here to stop.`,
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
