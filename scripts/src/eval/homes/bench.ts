// pnpm bench:homes [--houses <n>] [--turns <n>]
// How long one answer takes, with a whole city in memory: learn from what was said, rank every home
// and write the first page. Then the time for the next page. Fails when either is over its limit.
import { availableParallelism, loadavg } from "node:os";

import type { Evidence } from "@tokyo/shared";

import { createRandom } from "../../homes/sample/random.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { quantile } from "../../lib/stats.js";
import { KINDS, drawSeeker, engineFor, inventoryFor, makeCity } from "./users.js";

const HOUSES = 20_000;
const AREAS = 900;
const SEED = 20261226;
const TURNS = 4;
const PEOPLE_PER_KIND = 2;
const PAGE = 20;
const ANSWER_LIMIT_MS = 500;
const PAGE_LIMIT_MS = 100;

interface Turn {
  learnMs: number;
  answerMs: number;
  pageMs: number;
}

function timed(work: () => void): number {
  const start = performance.now();
  work();
  return performance.now() - start;
}

// A conversation: each turn says one more thing about the homes on screen. Every answer is given
// twice from the same start and the quicker one counts, so other programs on the machine do not.
function talk(open: ReturnType<typeof opened>, turns: number): Turn[] {
  const { engine, inventory } = open;
  const page = (from: number) =>
    engine.homes(inventory).list({ sort: "best", only: [], from, count: PAGE }).rows;
  const answer = (item: Evidence): Turn => {
    const learnMs = timed(() => engine.observe(item));
    const rankMs = timed(() => {
      engine.homes(inventory).recommend();
      page(0);
    });
    return { learnMs, answerMs: learnMs + rankMs, pageMs: timed(() => page(PAGE)) };
  };
  const out: Turn[] = [];
  engine.homes(inventory).recommend();
  for (let turn = 0; turn < turns; turn++) {
    const session = engine.homes(inventory);
    const seen = page(0).slice(turn, turn + 4);
    const [chosen, ...over] = seen.map((row) => session.vector(row.houseId));
    if (!chosen || over.length === 0) break;
    const id = `turn${String(turn)}`;
    const item: Evidence = {
      id,
      type: "choose_home",
      chosen,
      over,
      strength: "normal",
      source: "tap",
    };
    const first = answer(item);
    engine.removeEvidence(id);
    const second = answer(item);
    out.push(first.answerMs < second.answerMs ? first : second);
  }
  return out;
}

function opened(city: ReturnType<typeof makeCity>, seed: number, kind: (typeof KINDS)[number]) {
  const seeker = drawSeeker(createRandom(seed), city, kind);
  const engine = engineFor(city, seeker, seed);
  const said = { strength: "normal", source: "tap", space: city.space.spaceId } as const;
  engine.observe({ ...said, type: "style_word", word: "modern", sign: 1 });
  return { engine, inventory: inventoryFor(city, seeker) };
}

const line = (name: string, values: readonly number[]): string =>
  `${name.padEnd(28)} ${[0.5, 0.95, 1].map((q) => quantile(values, q).toFixed(0).padStart(6)).join("")}`;

function main(): void {
  const argv = process.argv.slice(2);
  const houses = Number(parseFlagValue(argv, "--houses") ?? HOUSES);
  const turns = Number(parseFlagValue(argv, "--turns") ?? TURNS);
  const city = makeCity({ houses, areas: AREAS, seed: SEED });
  // The first person warms the compiler up and is not counted.
  talk(opened(city, SEED, KINDS[2]), turns);
  console.log(
    `${String(city.stored.houses.length)} houses, ${String(city.stored.rooms.length)} rooms; ` +
      `load ${loadavg()[0]!.toFixed(1)} on ${String(availableParallelism())} cores`,
  );
  console.log(`${"ms".padEnd(28)}    p50   p95   max`);
  const all: Turn[] = [];
  for (const [k, kind] of KINDS.entries()) {
    const mine = Array.from({ length: PEOPLE_PER_KIND }, (_, p) =>
      talk(opened(city, SEED + 100 * k + p + 1, kind), turns),
    ).flat();
    console.log(
      line(
        kind,
        mine.map((turn) => turn.answerMs),
      ),
    );
    all.push(...mine);
  }
  const answers = all.map((turn) => turn.answerMs);
  const pages = all.map((turn) => turn.pageMs);
  console.log(
    line(
      "of which learning",
      all.map((turn) => turn.learnMs),
    ),
  );
  console.log(line(`all ${String(all.length)} answers`, answers));
  console.log(line("next page", pages));
  const failures = [
    ["an answer", quantile(answers, 0.95), ANSWER_LIMIT_MS] as const,
    ["the next page", quantile(pages, 0.95), PAGE_LIMIT_MS] as const,
  ].filter(([, p95, limit]) => !(p95 < limit));
  for (const [what, p95, limit] of failures) {
    console.error(`FAIL: ${what} takes ${p95.toFixed(0)} ms at p95, over ${String(limit)} ms`);
  }
  if (failures.length > 0) process.exitCode = 1;
  else console.log("PASS");
}

runIfMain(import.meta.url, main, "message-only");
