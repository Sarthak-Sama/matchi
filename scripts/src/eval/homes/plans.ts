// Scores the floor plan reader against plans labelled by eye before any model saw them.
// The plans and labels.json live in data/private/plans. Each run pays for one reading a plan.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Bedroom } from "@tokyo/shared";
import { readPlan } from "@tokyo/shared/server";

import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { repoPath } from "../repo.js";

interface Label {
  file: string;
  set: "test" | "dev";
  source: string;
  layout: string;
  statedTatami: number[];
  // For each stated size, in order: reached without crossing another room.
  ownDoor: boolean[];
}

function loadLabels(path: string): Label[] {
  const labels = JSON.parse(readFileSync(path, "utf8")) as Label[];
  for (const label of labels) {
    if (label.statedTatami.length !== label.ownDoor.length) {
      throw new Error(`${label.file}: one ownDoor is needed for each stated size`);
    }
  }
  return labels;
}

const AT_ONCE = 4;
const RIGHT_NEEDED = 0.9;
const HARMFUL_ALLOWED = 1;

type Verdict = "yes" | "no" | "unknown";

// Whether every bedroom has its own door.
function verdictOf(bedrooms: readonly Bedroom[]): Verdict {
  if (bedrooms.some((b) => b.ownDoor === false)) return "no";
  return bedrooms.every((b) => b.ownDoor === true) ? "yes" : "unknown";
}

const truthOf = (label: Label): Bedroom[] =>
  label.statedTatami.map((tatami, i) => ({ tatami, ownDoor: label.ownDoor[i]! }));

// Rooms of one size can't be told apart, so bedrooms are compared as a set.
const asSet = (bedrooms: readonly Bedroom[]): string =>
  bedrooms
    .map((b) => `${b.tatami}:${b.ownDoor}`)
    .sort()
    .join(" ");

// Walk-through bedrooms passed as private, the mistake that puts two friends in one room.
function passedAsPrivate(said: readonly Bedroom[], truth: readonly Bedroom[]): number {
  const own = (rooms: readonly Bedroom[], size: number | null): number =>
    rooms.filter((b) => b.tatami === size && b.ownDoor === true).length;
  const sizes = [...new Set(truth.map((b) => b.tatami))];
  return sizes.reduce<number>(
    (sum, size) => sum + Math.max(0, own(said, size) - own(truth, size)),
    0,
  );
}

// What is known without a plan: 2K has a walk-through room, anything larger does not.
const fromLayout = (layout: string): Verdict => (layout === "2K" ? "no" : "yes");

const mimeOf = (file: string) => {
  if (file.endsWith(".png")) return "image/png" as const;
  return file.endsWith(".webp") ? ("image/webp" as const) : ("image/jpeg" as const);
};

interface Spent {
  calls: number;
  yen: number;
}

async function spent(db: {
  query: (text: string) => Promise<{ rows: unknown[] }>;
}): Promise<Spent> {
  const { rows } = await db.query(
    `SELECT coalesce(sum(turns), 0)::int AS calls, coalesce(sum(tokens), 0)::float8 / 1000 AS yen
     FROM public.agent_usage WHERE key = 'vision_milliyen'`,
  );
  return rows[0] as Spent;
}

function report(results: { label: Label; said: Bedroom[] }[]): void {
  let right = 0;
  let unknown = 0;
  let baseline = 0;
  let harmful = 0;
  const harmfulFiles: string[] = [];
  const otherMisses: string[] = [];
  for (const { label, said } of results) {
    const truth = truthOf(label);
    const passed = passedAsPrivate(said, truth);
    const line = `${label.file} ${label.layout}: truth ${asSet(truth)}, read ${asSet(said)}`;
    if (asSet(said) === asSet(truth)) right++;
    else if (passed === 0) otherMisses.push(line);
    if (passed > 0) harmfulFiles.push(line);
    harmful += passed;
    if (verdictOf(said) === "unknown") unknown++;
    if (fromLayout(label.layout) === verdictOf(truth)) baseline++;
  }
  const n = results.length;
  const percent = (k: number): string => `${k}/${n} (${Math.round((100 * k) / n)}%)`;
  console.log(`Flats read right: ${percent(right)}. Left unknown: ${percent(unknown)}.`);
  console.log(`From the layout name alone: ${percent(baseline)}.`);
  console.log(`\nWalk-through bedrooms wrongly given their own door: ${harmful}`);
  for (const line of harmfulFiles) console.log(`  ${line}`);
  console.log(`\nOther misses (no one is misled into sharing a room): ${otherMisses.length}`);
  for (const line of otherMisses) console.log(`  ${line}`);
  const passes = right / n >= RIGHT_NEEDED && harmful <= HARMFUL_ALLOWED;
  console.log(`\nBar (90% right, at most one harmful): ${passes ? "met" : "not met"}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      dir: { type: "string", default: repoPath("data/private/plans") },
      set: { type: "string", default: "test" },
    },
  });
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  const file = (name: string): string => resolve(values.dir, name);
  const labels = loadLabels(file("labels.json")).filter((label) => label.set === values.set);
  if (labels.length === 0) throw new Error(`No ${values.set} plans in ${values.dir}`);

  await withPool(async (db) => {
    const before = await spent(db);
    const results: { label: Label; said: Bedroom[] }[] = [];
    for (let i = 0; i < labels.length; i += AT_ONCE) {
      const batch = labels.slice(i, i + AT_ONCE).map(async (label) => {
        const plan = { bytes: readFileSync(file(label.file)), mime: mimeOf(label.file) };
        return { label, said: await readPlan(plan, label.statedTatami, { db }) };
      });
      results.push(...(await Promise.all(batch)));
    }
    const after = await spent(db);
    const calls = after.calls - before.calls;
    if (calls === 0) throw new Error("The model was never asked: not configured, or over the cap");

    const sources = [...new Set(labels.map((l) => l.source))].join(", ");
    console.log(`${results.length} ${values.set} plans (${sources})`);
    report(results);
    const yen = after.yen - before.yen;
    console.log(
      `${calls} model calls, ¥${yen.toFixed(2)} in all, ¥${(yen / results.length).toFixed(3)} a plan`,
    );
  });
}

await main();
