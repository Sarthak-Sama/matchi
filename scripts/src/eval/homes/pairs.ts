// pnpm eval:pairs                choose between two photos on a local page, 300 times, about 15
//                                minutes; stop and come back at any time
// pnpm eval:pairs --score        do your taps teach Matchi more than your words do?
// pnpm eval:pairs --pretend 40   the same measured on invented people looking at the real photos
import { createHash } from "node:crypto";

import type { Pool } from "pg";

import type { StatedWord } from "../../../../shared/dist/engine/homes/taste-learn.js";
import { createRandom, type Random } from "../../homes/sample/random.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { mean } from "../../lib/stats.js";
import { privatePath } from "../repo.js";
import {
  readPrivate,
  servePage,
  writePrivate,
  type Asked,
  type Progress,
  type Questions,
} from "./local-page.js";
import { savingOf } from "./judge.js";
import {
  SHIPPED,
  learnTaste,
  likelyRange,
  loadStyleNumbers,
  type Settings,
  type StyleNumbers,
  type Tap,
} from "./style-fit.js";
import { dot, unit } from "./users.js";

const PAIRS = 300;
const PORT = 4185;
const LEAST_TO_SCORE = 40;
// Every third pair shows two kitchens, the rest two rooms.
const KITCHEN_EVERY = 3;
const SAME_PICTURE = 0.98;
const NEITHER = "neither";

interface Photo {
  // The building, so that nobody is judged by a photo of a home they already chose.
  home: string;
  type: string;
  numbers: string;
}
interface Choice {
  a: string;
  b: string;
  // Null when neither was better.
  chosen: string | null;
}
// No name, address or link: homes from some sites may not be kept for more than a day.
interface Answers {
  words: Record<string, 1 | -1 | 0>;
  choices: Choice[];
  photos: Record<string, Photo>;
}
const NO_ANSWERS: Answers = { words: {}, choices: [], photos: {} };

const hashOf = (...parts: string[]): string =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 16);

// ---- The page

interface ShownPhoto extends Photo {
  id: string;
  url: string;
}

const PHOTOS_SQL = `
  SELECT DISTINCT ON (home, p.room_type)
    coalesce(nullif(h.name_ja, ''), h.house_id::text) AS home, p.room_type AS type, p.url,
    translate(encode(p.embedding, 'base64'), E'\\n', '') AS numbers
  FROM public.house_photos p JOIN public.houses h USING (house_id)
  JOIN public.listing_sources s USING (source_id)
  WHERE p.style IS NOT NULL AND p.room_type IN ('room', 'kitchen') AND p.url ~* '^https?://'
    AND s.kind <> 'sample' AND s.photo_display <> 'none' AND h.duplicate_of IS NULL
    AND (h.expires_at IS NULL OR h.expires_at > now())
  ORDER BY home, p.room_type, p.photo_id`;

async function photosToShow(pool: Pool): Promise<ShownPhoto[]> {
  const { rows } = await pool.query<Omit<ShownPhoto, "id">>(PHOTOS_SQL);
  return rows
    .map((row) => ({ ...row, home: hashOf(row.home), id: hashOf(row.home, row.url) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

const embeddingOf = ({ numbers }: Photo): Float32Array => {
  const bytes = Buffer.from(numbers, "base64");
  return Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
};
const nearlySame = (a: Photo, b: Photo): boolean =>
  dot(embeddingOf(a), embeddingOf(b)) > SAME_PICTURE;

// The two photos of one kind seen least so far, of two buildings, that were not a pair before.
function nextPair(
  photos: readonly ShownPhoto[],
  choices: readonly Choice[],
): [ShownPhoto, ShownPhoto] | null {
  const seen = new Map<string, number>();
  const pairs = new Set<string>();
  const keyOf = (a: string, b: string): string => [a, b].sort().join();
  for (const { a, b } of choices) {
    seen.set(a, (seen.get(a) ?? 0) + 1);
    seen.set(b, (seen.get(b) ?? 0) + 1);
    pairs.add(keyOf(a, b));
  }
  const turn = String(choices.length);
  const pairOf = (type: string): [ShownPhoto, ShownPhoto] | null => {
    const waiting = photos
      .filter((photo) => photo.type === type)
      .map((photo) => ({ photo, times: seen.get(photo.id) ?? 0, at: hashOf(turn, photo.id) }))
      .sort((a, b) => a.times - b.times || (a.at < b.at ? -1 : 1))
      .map(({ photo }) => photo);
    for (const [i, first] of waiting.entries()) {
      const second = waiting
        .slice(i + 1)
        .find(
          (other) =>
            other.home !== first.home &&
            !pairs.has(keyOf(first.id, other.id)) &&
            !nearlySame(first, other),
        );
      if (second) return [first, second];
    }
    return null;
  };
  const isKitchen = choices.length % KITCHEN_EVERY === KITCHEN_EVERY - 1;
  return pairOf(isKitchen ? "kitchen" : "room") ?? pairOf(isKitchen ? "room" : "kitchen");
}

const wordQuestion = (word: string): Asked => ({
  id: `word:${word}`,
  title: `First, in words. Do you like a home that looks ${word}?`,
  photos: [],
  pick: false,
  choices: [
    { key: "1", label: "Yes", value: "1" },
    { key: "2", label: "No, I'd avoid it", value: "-1" },
    { key: "3", label: "It doesn't matter to me", value: "0" },
  ],
});

const pairQuestion = ([a, b]: readonly [ShownPhoto, ShownPhoto]): Asked => ({
  id: `${a.id},${b.id}`,
  title: `Going by looks alone, which ${a.type} would you rather live with?`,
  photos: [a, b].map(({ id, url, type }, i) => ({
    id,
    url,
    alt: `The ${type} on the ${i === 0 ? "left" : "right"}`,
  })),
  pick: true,
  choices: [{ key: "3", label: "No difference to me", value: NEITHER }],
});

function questionsFor(pool: Pool, words: readonly string[], file: string): Questions {
  const answers = readPrivate(file, NO_ANSWERS);
  // Not saved: a photo may load again tomorrow.
  const failed = new Set<string>();
  const save = (): void => writePrivate(file, answers);
  return {
    async next(): Promise<Progress> {
      const done = answers.choices.length;
      const word = words.find((one) => answers.words[one] === undefined);
      const photos = (await photosToShow(pool)).filter(({ id }) => !failed.has(id));
      const pair = done < PAIRS && !word ? nextPair(photos, answers.choices) : null;
      const pairing = pair && pairQuestion(pair);
      return {
        done,
        needed: PAIRS,
        notice:
          !word && !pair && done < PAIRS
            ? "There are no more photos to compare. More appear after the next search."
            : null,
        question: word ? wordQuestion(word) : pairing,
      };
    },
    async answer(id, value) {
      if (id.startsWith("word:")) {
        const sign = Number(value);
        if (sign !== 1 && sign !== -1 && sign !== 0) throw new Error("Not an answer");
        answers.words[id.slice(5)] = sign;
        return save();
      }
      const [a, b] = id.split(",");
      const photos = new Map((await photosToShow(pool)).map((photo) => [photo.id, photo]));
      const [first, second] = [photos.get(a!), photos.get(b ?? "")];
      if (!first || !second) throw new Error("That photo has gone. Reload the page.");
      if (![first.id, second.id, NEITHER].includes(value)) throw new Error("Not an answer");
      for (const { id: photoId, home, type, numbers } of [first, second]) {
        answers.photos[photoId] = { home, type, numbers };
      }
      answers.choices.push({
        a: first.id,
        b: second.id,
        chosen: value === NEITHER ? null : value,
      });
      save();
    },
    photoFailed(photoId) {
      failed.add(photoId);
      return Promise.resolve();
    },
    undo() {
      const last = Object.keys(answers.words).at(-1);
      if (answers.choices.length > 0) answers.choices.pop();
      else if (last !== undefined) delete answers.words[last];
      save();
      return Promise.resolve();
    },
    score: () => scoreAnswers(pool, file),
  };
}

// ---- The score

interface Pair extends Tap {
  homes: readonly [string, string];
}
interface Eye {
  stated: StatedWord[];
  pairs: Pair[];
}

const GROUPS = 6;
const TAPS_TRIED = [3, 10, 30, 100];
const DRAWS = 5;
const DIMS = [8, 12, 16, 24];
const PULLS = [0.75, 1.5, 3];
const SPREADS = [0.25, 1, 4, 16];

const shippedFor = ({ stated }: Eye): Settings => ({
  dims: SHIPPED.dims,
  pull: SHIPPED.pull,
  spread: SHIPPED.spread * (stated.length > 0 ? SHIPPED.leash : 1),
});

const winOf = (gap: number): number => (Math.sign(gap) + 1) / 2;

interface Block {
  tested: number[];
  learned: number[];
}

// Homes fall into groups. A pair is judged only by what was learned from pairs that show neither
// of its homes' groups.
function blocksOf({ pairs }: Eye): Block[] {
  const homes = [...new Set(pairs.flatMap((pair) => pair.homes))].sort();
  const group = new Map(homes.map((home, i) => [home, i % GROUPS]));
  const groupsOf = (i: number): [number, number] => {
    const [a, b] = pairs[i]!.homes.map((home) => group.get(home)!);
    return [Math.min(a!, b!), Math.max(a!, b!)];
  };
  const byGroups = new Map<string, number[]>();
  pairs.forEach((_, i) => {
    const key = groupsOf(i).join();
    byGroups.set(key, [...(byGroups.get(key) ?? []), i]);
  });
  return [...byGroups.values()].map((tested) => {
    const out = groupsOf(tested[0]!);
    const learned = pairs.flatMap((_, i) => (groupsOf(i).some((g) => out.includes(g)) ? [] : [i]));
    return { tested, learned };
  });
}

// For every pair, whether it was called right, by taps on other homes.
function calledRight(
  numbers: StyleNumbers,
  eye: Eye,
  blocks: readonly Block[],
  settings: Settings,
  take: (learned: readonly number[]) => readonly number[],
): number[] {
  const right = new Array<number>(eye.pairs.length).fill(0.5);
  for (const { tested, learned } of blocks) {
    const taps = take(learned).map((i) => eye.pairs[i]!);
    const judge = learnTaste(numbers, eye.stated, taps, settings);
    for (const i of tested) right[i] = winOf(judge(eye.pairs[i]!.chosen, eye.pairs[i]!.other));
  }
  return right;
}

const someOf = (learned: readonly number[], count: number, random: Random): number[] => {
  const left = [...learned];
  return Array.from(
    { length: Math.min(count, left.length) },
    () => left.splice(random.int(left.length), 1)[0]!,
  );
};

const percent = (share: number): string => `${(100 * share).toFixed(0)}%`;
const points = (share: number): string => `${share > 0 ? "+" : ""}${(100 * share).toFixed(1)}`;

const nameOf = ({ dims, pull, spread }: Settings): string =>
  `K ${String(dims)}, g ${String(pull)}, τ² ${String(spread)}/K`;

const allSettings = (hasWords: boolean): Settings[] =>
  DIMS.flatMap((dims) =>
    (hasWords ? PULLS : [SHIPPED.pull]).flatMap((pull) =>
      SPREADS.map((spread) => ({ dims, pull, spread })),
    ),
  );

function scoreEye(numbers: StyleNumbers, eye: Eye): string[] {
  const { pairs, stated } = eye;
  const blocks = blocksOf(eye);
  const shipped = shippedFor(eye);
  const all = (learned: readonly number[]): readonly number[] => learned;
  const shareOf = (right: readonly number[]): string => {
    const { low, high } = likelyRange(pairs.map(({ homes }, i) => ({ homes, value: right[i]! })));
    return `${percent(mean(right))} (${percent(low)} to ${percent(high)})`;
  };
  const gainOf = (after: readonly number[], before: readonly number[]) => {
    const gaps = after.map((value, i) => value - before[i]!);
    return {
      gain: mean(gaps),
      ...likelyRange(pairs.map(({ homes }, i) => ({ homes, value: gaps[i]! }))),
    };
  };
  const gainText = ({ gain, low, high }: ReturnType<typeof gainOf>): string =>
    `${points(gain)} points (${points(low)} to ${points(high)})`;

  const words = calledRight(numbers, eye, blocks, shipped, () => []);
  const said = stated.map(({ word, sign }) => (sign > 0 ? word : `not ${word}`)).join(", ");
  const lines = [
    `${String(pairs.length)} pairs with a choice. Your words: ${said || "none"}.`,
    "How often Matchi calls your choice, on homes it has not learned from (90% interval):",
    "",
    `  ${"Coin toss".padEnd(26)}50%`,
    `  ${"Your words only".padEnd(26)}${stated.length > 0 ? shareOf(words) : "50%, as you gave none"}`,
  ];
  const random = createRandom(300);
  for (const count of TAPS_TRIED) {
    if (count >= pairs.length / 2) continue;
    const draws = Array.from({ length: DRAWS }, () =>
      calledRight(numbers, eye, blocks, shipped, (learned) => someOf(learned, count, random)),
    );
    const right = pairs.map((_, i) => mean(draws.map((draw) => draw[i]!)));
    lines.push(
      `  ${`Words and ${String(count)} choices`.padEnd(26)}${shareOf(right).padEnd(22)}${gainText(gainOf(right, words))}`,
    );
  }
  const taps = calledRight(numbers, eye, blocks, shipped, all);
  const gain = gainOf(taps, words);
  lines.push(
    `  ${"Words and all the others".padEnd(26)}${shareOf(taps).padEnd(22)}${gainText(gain)}`,
    "",
    gain.low > 0
      ? "PASS: learning from your choices beats your words alone."
      : "NOT SHOWN: learning from your choices does not clearly beat your words alone.",
    "",
    "Other settings, by all the other choices:",
  );
  const tried = allSettings(stated.length > 0).map((settings) => ({
    settings,
    right: calledRight(numbers, eye, blocks, settings, all),
  }));
  for (const dims of DIMS) {
    const best = tried
      .filter(({ settings }) => settings.dims === dims)
      .reduce((a, b) => (mean(b.right) > mean(a.right) ? b : a));
    lines.push(`  best with ${nameOf(best.settings).padEnd(28)}${percent(mean(best.right))}`);
  }
  // The best of many settings looks better than it is, so each pair is judged by the settings that
  // did best on the other homes.
  const honest = new Array<number>(pairs.length).fill(0.5);
  for (const { tested, learned } of blocks) {
    const on = (right: readonly number[]): number => mean(learned.map((i) => right[i]!));
    const best = tried.reduce((a, b) => (on(b.right) > on(a.right) ? b : a));
    for (const i of tested) honest[i] = best.right[i]!;
  }
  const change = gainOf(honest, taps);
  const best = tried.reduce((a, b) => (mean(b.right) > mean(a.right) ? b : a));
  lines.push(
    `  today's: ${nameOf(shipped)}   ${percent(mean(taps))}`,
    `  Choosing settings on some homes and testing on others: ${gainText(change)} against today's.`,
    change.low > 0
      ? `CHANGE: ${nameOf(best.settings)} is better.`
      : "KEEP today's settings: no other choice is clearly better.",
  );
  return lines;
}

function eyeOf(answers: Answers, numbers: StyleNumbers): Eye {
  return {
    stated: numbers.words.flatMap((word) => {
      const sign = answers.words[word] ?? 0;
      return sign === 0 ? [] : [{ word, sign }];
    }),
    pairs: answers.choices.flatMap(({ a, b, chosen }) => {
      if (chosen === null) return [];
      const [yes, no] = chosen === a ? [a, b] : [b, a];
      const [first, second] = [answers.photos[yes]!, answers.photos[no]!];
      return [
        {
          chosen: numbers.centred(first),
          other: numbers.centred(second),
          homes: [first.home, second.home] as const,
        },
      ];
    }),
  };
}

const TOO_FEW_PHOTOS = "Matchi has not read enough home photos yet to compare looks.";

async function scoreAnswers(pool: Pool, file: string): Promise<string> {
  const answers = readPrivate(file, NO_ANSWERS);
  const chosen = answers.choices.filter((choice) => choice.chosen !== null).length;
  if (chosen < LEAST_TO_SCORE) {
    return (
      `The owner's pairs are still missing: ${String(chosen)} of ${String(PAIRS)} chosen, and ${String(LEAST_TO_SCORE)} are the fewest worth scoring.\n` +
      "So nobody real has shown yet that photo taps beat words, and K, g and τ stay as they are.\n" +
      "To choose them: pnpm eval:pairs"
    );
  }
  const numbers = await loadStyleNumbers(pool);
  if (!numbers) return TOO_FEW_PHOTOS;
  const lines = scoreEye(numbers, eyeOf(answers, numbers));
  if (answers.choices.length < PAIRS) {
    lines.push("", `A first look. It counts once all ${String(PAIRS)} are chosen.`);
  }
  return lines.join("\n");
}

// ---- Invented people looking at the real photos

const LOVED = 3;
const LITERAL = 0.2;
const GLANCE_SD = 0.2;
const SLIP = 0.1;
const TEST_PAIRS = 400;
const WORD_NEEDED = 0.5;
// A word captures a taste when it puts two photos in the person's own order at least this often.
export const CAPTURED = 2 / 3;

// Their taste is closeness to three loved photos in all 768 numbers, so nobody is made to fit the
// model. A word is theirs when the photos they love stand out by it. One in five means exactly what
// the word says and nothing else, which is whom taps could hurt most.
function pretendEye(numbers: StyleNumbers, random: Random) {
  const photos = numbers.reference.map(unit);
  const first = random.pick(photos);
  const near = [...photos]
    .sort((a, b) => dot(b, first) - dot(a, first))
    .slice(0, Math.ceil(photos.length / 10));
  const loved = [near[0]!, ...Array.from({ length: LOVED - 1 }, () => random.pick(near))];
  const literal = random.chance(LITERAL) ? random.int(numbers.words.length) : null;
  const close = numbers.reference.map((photo, i) =>
    literal === null
      ? Math.max(...loved.map((one) => dot(one, photos[i]!)))
      : dot(photo, numbers.wordVectors[literal]!),
  );
  const order = [...close].sort((a, b) => a - b);
  const liking = close.map((value) => order.indexOf(value) / order.length);
  const favourites = [...liking.keys()].sort((a, b) => liking[b]! - liking[a]!).slice(0, 8);
  const stated = numbers.words
    .map((word, w) => ({
      word,
      score: mean(favourites.map((i) => dot(numbers.reference[i]!, numbers.wordVectors[w]!))),
    }))
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
    .slice(0, 1)
    .filter(({ score }) => Math.abs(score) >= WORD_NEEDED)
    .map(({ word, score }): StatedWord => ({ word, sign: score > 0 ? 1 : -1 }));
  const isTest = liking.map(() => random.chance(0.5));
  const from = (test: boolean): number[] =>
    [...liking.keys()].filter((i) => isTest[i] === test && !loved.includes(photos[i]!));
  const tasteOfWords = learnTaste(numbers, stated, [], shippedFor({ stated, pairs: [] }));
  const pairs = (test: boolean, count: number, glance: number): Tap[] => {
    const pool = from(test);
    return Array.from({ length: count }, () => {
      const a = random.pick(pool);
      let b = random.pick(pool);
      while (b === a) b = random.pick(pool);
      const gap = liking[a]! - liking[b]! + glance * Math.SQRT2 * random.normal();
      const isFirst = glance > 0 && random.chance(SLIP) ? random.chance(0.5) : gap > 0;
      const [yes, no] = isFirst ? [a, b] : [b, a];
      return { chosen: numbers.reference[yes]!, other: numbers.reference[no]! };
    });
  };
  const tests = pairs(true, TEST_PAIRS, 0);
  return {
    stated,
    isLiteral: literal !== null,
    wordsRight: mean(tests.map(({ chosen, other }) => winOf(tasteOfWords(chosen, other)))),
    taps: pairs(false, 100, GLANCE_SD),
    tests,
  };
}

function scorePretend(numbers: StyleNumbers, count: number, seed: number): string[] {
  const random = createRandom(seed);
  const people = Array.from({ length: count }, () => pretendEye(numbers, random));
  const rightFor = (
    { stated, tests }: (typeof people)[number],
    taps: readonly Tap[],
    settings: Settings,
  ): number => {
    const judge = learnTaste(numbers, stated, taps, settings);
    return mean(tests.map(({ chosen, other }) => winOf(judge(chosen, other))));
  };
  const lines = [
    `INVENTED people, not the owner: ${String(count)} tastes over ${String(numbers.reference.length)} real photos.`,
    "How often the choice between two unseen photos is called right, and against today's settings:",
  ];
  const isLoose = ({ stated, isLiteral }: (typeof people)[number]): boolean =>
    stated.length > 0 && !isLiteral;
  const groups = [
    ["whose word is all their taste", people.filter(({ isLiteral }) => isLiteral)],
    [
      "whose word captures their taste",
      people.filter((person) => isLoose(person) && person.wordsRight >= CAPTURED),
    ],
    [
      "whose word misses their taste",
      people.filter((person) => isLoose(person) && person.wordsRight < CAPTURED),
    ],
    ["who had no word", people.filter(({ stated }) => stated.length === 0)],
  ] as const;
  for (const [name, of] of groups) {
    if (of.length === 0) continue;
    const hasWords = of[0]!.stated.length > 0;
    const today = shippedFor({ stated: of[0]!.stated, pairs: [] });
    const bare = of.map(({ wordsRight }) => wordsRight);
    lines.push("", `${String(of.length)} ${name}. Words alone: ${percent(mean(bare))}`);
    for (const taps of [3, 10]) {
      const rightBy = (settings: Settings): number[] =>
        of.map((person) => rightFor(person, person.taps.slice(0, taps), settings));
      const now = rightBy(today);
      const against = (right: readonly number[], before: readonly number[]): string => {
        const {
          yen: gain,
          low,
          high,
        } = savingOf(
          right.map((value, i) => value - before[i]!),
          seed,
        );
        return `${points(gain)} (${points(low)} to ${points(high)})`;
      };
      lines.push(
        `  ${String(taps)} choices, today's ${nameOf(today)}: ${percent(mean(now))}, ${against(now, bare)} on words alone`,
        `    other K: ${DIMS.filter((dims) => dims !== today.dims)
          .map((dims) => `${String(dims)}: ${against(rightBy({ ...today, dims }), now)}`)
          .join("   ")}`,
        `    ${"against today's".padEnd(18)}${SPREADS.map((spread) => `τ² ${String(spread)}/K`.padStart(11)).join("")}`,
        ...(hasWords ? PULLS : [today.pull]).map((pull) => {
          const cells = SPREADS.map((spread) =>
            points(mean(rightBy({ ...today, pull, spread })) - mean(now)).padStart(11),
          );
          return `    ${`g ${String(pull)}`.padEnd(18)}${cells.join("")}`;
        }),
      );
    }
  }
  return lines;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const file = parseFlagValue(argv, "--file") ?? privatePath("pairs.json");
  const pretend = parseFlagValue(argv, "--pretend");
  assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
  await withPool(async (pool) => {
    if (argv.includes("--score")) return console.log(await scoreAnswers(pool, file));
    const numbers = await loadStyleNumbers(pool);
    if (!numbers) return console.log(TOO_FEW_PHOTOS);
    if (pretend !== undefined) {
      const seed = Number(parseFlagValue(argv, "--seed") ?? 1);
      return console.log(scorePretend(numbers, Number(pretend), seed).join("\n"));
    }
    const port = Number(parseFlagValue(argv, "--port") ?? PORT);
    await servePage(questionsFor(pool, numbers.words, file), port);
  });
}

runIfMain(import.meta.url, main, "message-only");
