import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { read, type ReadResult, type ReadRoom, siteFor } from "@tokyo/shared";
import { pageTreeFromHtml } from "@tokyo/shared/server";

import { runIfMain } from "../../lib/cli.js";

// Saved pages are kept only in the main checkout, which every worktree shares.
function pagesDir(): string {
  const git = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return join(dirname(git.toString().trim()), "data/private/pages");
}

const MONEY = ["common", "utilities", "deposit", "key_money"] as const;

type Yen = number | null;
// Fees counted by hand: 0 is "none", null is "the page doesn't say", and a left-out one isn't judged.
interface ExpectedRoom extends Partial<Record<(typeof MONEY)[number], Yen>> {
  label?: string | null;
  rentYen: number;
  sizeSqm?: number | null;
}
interface Expected {
  url: string;
  // When the page was saved, so that dates without a year are read as they were meant.
  savedAt?: string;
  rooms: ExpectedRoom[];
  houses: { name: string; rentFromYen: Yen; rentToYen: Yen }[];
}

function expectedIn(path: string): Record<string, Expected> {
  if (!existsSync(path)) return {};
  const pages = JSON.parse(readFileSync(path, "utf8")) as Record<string, Partial<Expected>>;
  return Object.fromEntries(
    Object.entries(pages).map(([file, { url, savedAt, rooms = [], houses = [] }]) => {
      if (!url) throw new Error(`${file} in ${path} needs the page's url`);
      if (rooms.some((room) => !Number.isInteger(room.rentYen)))
        throw new Error(`A room of ${file} in ${path} needs a whole rentYen`);
      return [file, { url, savedAt, rooms, houses }];
    }),
  );
}

function feeOf(room: ReadRoom, key: (typeof MONEY)[number]): number | null {
  const fee = room.fees?.[key];
  if (fee?.state === "known") return fee.yen;
  return fee?.state === "zero" ? 0 : null;
}

// Every figure read must be the one counted by hand; a figure left out makes the row incomplete.
function judge(room: ReadRoom, hand: ExpectedRoom): "right" | "incomplete" | "wrong" {
  if (room.rentYen !== hand.rentYen) return "wrong";
  if (hand.label && room.label && hand.label !== room.label) return "wrong";
  const pairs = MONEY.filter((key) => hand[key] !== undefined).map((key) => [
    feeOf(room, key),
    hand[key],
  ]);
  if (hand.sizeSqm !== undefined) pairs.push([room.sizeSqm, hand.sizeSqm]);
  if (pairs.some(([got, want]) => got !== null && got !== want)) return "wrong";
  return pairs.every(([got, want]) => got === want) ? "right" : "incomplete";
}

interface Marks {
  expected: number;
  right: number;
  incomplete: number;
  wrong: number;
}

function markRooms(rooms: readonly ReadRoom[], expected: readonly ExpectedRoom[]): Marks {
  const left = [...expected];
  const marks: Marks = { expected: expected.length, right: 0, incomplete: 0, wrong: 0 };
  const take = (room: ReadRoom, verdict: "right" | "incomplete"): boolean => {
    const at = left.findIndex((hand) => judge(room, hand) === verdict);
    if (at < 0) return false;
    left.splice(at, 1);
    marks[verdict] += 1;
    return true;
  };
  const rest = rooms.filter((room) => !take(room, "right"));
  for (const room of rest) if (!take(room, "incomplete")) marks.wrong += 1;
  return marks;
}

function markHouses(result: ReadResult, expected: Expected["houses"]): Marks {
  const key = (h: { name: string; rentFromYen: number | null; rentToYen: number | null }): string =>
    `${h.name}|${h.rentFromYen}|${h.rentToYen}`;
  const left = expected.map(key);
  let right = 0;
  for (const house of result.houses) {
    const at = left.indexOf(key(house));
    if (at < 0) continue;
    left.splice(at, 1);
    right += 1;
  }
  return { expected: expected.length, right, incomplete: 0, wrong: result.houses.length - right };
}

function readPage(html: string, hand: Expected | undefined): { result: ReadResult; ms: number } {
  const url = hand?.url ?? "https://unknown.invalid/";
  const start = performance.now();
  const now = hand?.savedAt ? new Date(hand.savedAt) : new Date();
  const result = read(pageTreeFromHtml(html), url, siteFor(url) ?? undefined, now);
  return { result, ms: Math.round(performance.now() - start) };
}

function main(): void {
  const { values } = parseArgs({ options: { dir: { type: "string" } } });
  const dir = values.dir ?? pagesDir();
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".html")) : [];
  if (!files.length) {
    console.log(`No saved pages in ${dir}. Save some .html files there to run this eval.`);
    return;
  }
  const expected = expectedIn(join(dir, "expected.json"));
  const total: Marks = { expected: 0, right: 0, incomplete: 0, wrong: 0 };
  const rows = files.sort().map((file) => {
    const hand = expected[file];
    const { result, ms } = readPage(readFileSync(join(dir, file), "utf8"), hand);
    const row = {
      file,
      rooms: result.rooms.length,
      houses: result.houses.length,
      stated: result.statedFree,
      rejected: result.rejected.length,
      ms,
    };
    if (!hand) return { ...row, right: "not counted by hand" };
    const rooms = markRooms(result.rooms, hand.rooms);
    const houses = markHouses(result, hand.houses);
    for (const key of ["expected", "right", "incomplete", "wrong"] as const)
      total[key] += rooms[key] + houses[key];
    return {
      ...row,
      right: `${rooms.right + houses.right} of ${rooms.expected + houses.expected}`,
      incomplete: rooms.incomplete,
      wrong: rooms.wrong + houses.wrong,
    };
  });
  console.table(rows);
  if (!total.expected && !total.wrong) {
    console.log("No page has hand counts yet. Add them to expected.json beside the pages.");
    return;
  }
  const share = total.expected ? ((total.right / total.expected) * 100).toFixed(1) : "0";
  console.log(
    `Right: ${total.right} of ${total.expected} (${share}%). Incomplete: ${total.incomplete}. ` +
      `Wrong rows past the checks: ${total.wrong}.`,
  );
  if (total.wrong > 0 || total.right < total.expected * 0.95) process.exitCode = 1;
}

runIfMain(import.meta.url, async () => main());
