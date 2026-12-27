// pnpm eval:words                  which style words are proven on photos labelled by hand
// pnpm eval:words --label minimal  label 30 photos for one word on a local page, about 3 minutes
import { createHash } from "node:crypto";

import type { Pool } from "pg";

import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { mean } from "../../lib/stats.js";
import { privatePath } from "../repo.js";
import { readPrivate, servePage, writePrivate, type Questions } from "./local-page.js";
import { likelyRange, loadStyleNumbers, workerModules, type StyleNumbers } from "./style-fit.js";
import { dot } from "./users.js";

const PORT = 4186;
const PHOTOS = 30;
// Rare looks need more photos before there are enough of each to compare.
const MOST_PHOTOS = 90;
const LEAST_OF_EACH = 6;
const PASS_SHARE = 0.75;

interface Label {
  // Null when they could not tell, or the photo would not load.
  is: boolean | null;
  home: string;
  type: string;
  numbers: string;
}
type Labels = Record<string, Record<string, Label>>;

const FILE = (): string => privatePath("word-labels.json");
const hashOf = (...parts: string[]): string =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 16);

// One room of each building.
const PHOTOS_SQL = `
  SELECT DISTINCT ON (home) coalesce(nullif(h.name_ja, ''), h.house_id::text) AS home,
    p.room_type AS type, p.url, translate(encode(p.embedding, 'base64'), E'\\n', '') AS numbers
  FROM public.house_photos p JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE p.style IS NOT NULL AND p.room_type = 'room' AND p.url ~* '^https?://'
    AND s.kind <> 'sample' AND s.photo_display <> 'none' AND h.duplicate_of IS NULL
    AND (h.expires_at IS NULL OR h.expires_at > now())
  ORDER BY home, p.photo_id`;

const countOf = (labels: Record<string, Label>, is: boolean | null): number =>
  Object.values(labels).filter((label) => label.is === is).length;

const isEnough = (labels: Record<string, Label>): boolean => {
  const [yes, no] = [countOf(labels, true), countOf(labels, false)];
  if (yes + no >= MOST_PHOTOS) return true;
  return yes + no >= PHOTOS && Math.min(yes, no) >= LEAST_OF_EACH;
};

function questionsFor(pool: Pool, word: string): Questions {
  const labels = readPrivate<Labels>(FILE(), {});
  const own = (labels[word] ??= {});
  const waiting = async () => {
    const { rows } = await pool.query<{ home: string; type: string; url: string; numbers: string }>(
      PHOTOS_SQL,
    );
    // An order of its own for each word, that says nothing about the photos.
    return rows
      .map(({ url, home, ...row }) => ({ ...row, url, home: hashOf(home), id: hashOf(word, url) }))
      .filter(({ id }) => !own[id])
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  };
  const save = async (id: string, is: boolean | null): Promise<void> => {
    const photo = (await waiting()).find((one) => one.id === id);
    if (!photo) throw new Error("That photo has gone. Reload the page.");
    own[id] = { is, home: photo.home, type: photo.type, numbers: photo.numbers };
    writePrivate(FILE(), labels);
  };
  return {
    async next() {
      const [yes, no] = [countOf(own, true), countOf(own, false)];
      const photo = isEnough(own) ? undefined : (await waiting())[0];
      return {
        done: yes + no,
        needed: Math.max(PHOTOS, isEnough(own) ? yes + no : yes + no + 1),
        notice:
          yes + no >= PHOTOS && photo
            ? `So far ${String(yes)} yes and ${String(no)} no. A few more until there are ${String(LEAST_OF_EACH)} of each.`
            : null,
        question: photo
          ? {
              id: photo.id,
              title: `Would you call this room ${word}?`,
              photos: [{ id: photo.id, url: photo.url, alt: "A room" }],
              pick: false,
              choices: [
                { key: "1", label: "Yes", value: "yes" },
                { key: "2", label: "No", value: "no" },
                { key: "3", label: "Can't tell", value: "unsure" },
              ],
            }
          : null,
      };
    },
    answer(id, value) {
      if (!["yes", "no", "unsure"].includes(value)) throw new Error("Not an answer");
      return save(id, value === "unsure" ? null : value === "yes");
    },
    photoFailed: (id) => save(id, null),
    undo() {
      const last = Object.keys(own).at(-1);
      if (last !== undefined) delete own[last];
      writePrivate(FILE(), labels);
      return Promise.resolve();
    },
    score: () => report(pool),
  };
}

interface Verdict {
  text: string;
  isProven: boolean;
}

// How often a photo called that ranks above one that isn't.
function verdictOf(
  numbers: StyleNumbers,
  direction: Float32Array,
  labels: Record<string, Label>,
): Verdict {
  const scored = Object.values(labels)
    .filter(({ is }) => is !== null)
    .map((label) => ({ ...label, score: dot(direction, numbers.centred(label)) }));
  const [yes, no] = [scored.filter(({ is }) => is), scored.filter(({ is }) => !is)];
  const counts = `${String(yes.length)} yes, ${String(no.length)} no`;
  if (Math.min(yes.length, no.length) < LEAST_OF_EACH) {
    return { text: `too few labels (${counts})`, isProven: false };
  }
  const pairs = yes.flatMap((a) =>
    no.map((b) => ({
      homes: [a.home, b.home] as const,
      value: (Math.sign(a.score - b.score) + 1) / 2,
    })),
  );
  const share = mean(pairs.map(({ value }) => value));
  const { low, high } = likelyRange(pairs);
  const percent = (value: number): string => `${(100 * value).toFixed(0)}%`;
  const isProven = share >= PASS_SHARE;
  return {
    text: `${isProven ? "PROVEN" : "FAILED"} ${percent(share)} (${percent(low)} to ${percent(high)}), ${counts}`,
    isProven,
  };
}

async function report(pool: Pool | null): Promise<string> {
  const worker = await workerModules();
  const labels = readPrivate<Labels>(FILE(), {});
  const labelled = Object.values(labels).some((own) => Object.keys(own).length > 0);
  const numbers = labelled && pool ? await loadStyleNumbers(pool) : null;
  const rows: { word: string; isUsed: boolean; verdict: Verdict }[] = [];
  for (const [word, described] of Object.entries(worker.STYLE_WORDS)) {
    const own = labels[word];
    const verdict =
      numbers && own
        ? verdictOf(numbers, await worker.contrastOf(described), own)
        : { text: "no labels", isProven: false };
    rows.push({ word, isUsed: described.checked, verdict });
  }
  const unproven = rows.filter(({ verdict }) => !verdict.isProven);
  const lineOf = ({ word, isUsed, verdict }: (typeof rows)[number]): string =>
    `  ${word.padEnd(16)}${(isUsed ? "used in ranking" : "not used").padEnd(18)}${verdict.text}`;
  return [
    `A word may affect ranking when it puts the right photo first at least ${String(100 * PASS_SHARE)}% of the time. A coin toss is 50%.`,
    ...rows.map(lineOf),
    "",
    `Unproven here: ${String(unproven.length)} of ${String(rows.length)} words.` +
      (unproven.some(({ isUsed }) => isUsed)
        ? ` Already used in ranking all the same: ${unproven
            .filter(({ isUsed }) => isUsed)
            .map(({ word }) => word)
            .join(", ")}.`
        : ""),
    "To label one: pnpm eval:words --label <word>",
  ].join("\n");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const word = parseFlagValue(argv, "--label");
  const hasLabels = Object.keys(readPrivate<Labels>(FILE(), {})).length > 0;
  if (word === undefined && !hasLabels) return console.log(await report(null));
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  await withPool(async (pool) => {
    if (word === undefined) return console.log(await report(pool));
    const { STYLE_WORDS } = await workerModules();
    if (!STYLE_WORDS[word]) {
      throw new Error(
        `"${word}" is not a style word. Choose from: ${Object.keys(STYLE_WORDS).join(", ")}`,
      );
    }
    const port = Number(parseFlagValue(argv, "--port") ?? PORT);
    await servePage(questionsFor(pool, word), port);
  });
}

runIfMain(import.meta.url, main, "message-only");
