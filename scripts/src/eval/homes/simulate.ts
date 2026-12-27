// pnpm eval:homes [--check-baseline | --write-baseline] [--big] [--people n] [--seeds n]
//   [--reacting n] [--reactions 4] [--taps 3] [--glance 0.2] [--unseen 0.05]
// pnpm eval:homes --crowd [--real] | --recall
// Invented people with wishes of their own choose among invented homes. How much worse off are
// they with our picks than with the home they would have found by looking at every one?
import type { Engine, HomeInventory } from "@tokyo/shared";

import {
  shortlistOf,
  standingOf,
  vectorOfPlace,
  type Place,
  type Ranking,
} from "../../../../shared/dist/engine/homes/recommend.js";
import { houseOfUnit } from "../../../../shared/dist/engine/homes/utility.js";
import { createRandom } from "../../homes/sample/random.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { assertLocalDatabaseUrl, withPool } from "../../lib/db.js";
import { mean, quantile } from "../../lib/stats.js";
import { calibrate, type CalibrationSample } from "../simulate/calibration.js";
import { currentPart, inPart, runInParts, sendPart, type Part } from "../simulate/parts.js";
import { chooseProbit } from "../simulate/users.js";
import {
  failuresAgainst,
  readBaseline,
  writeBaseline,
  type HomeSimConfig,
  type Measured,
} from "./baseline.js";
import {
  PICKS,
  averageOutcome,
  bestPerBuilding,
  judgeFor,
  outcomeOf,
  savingOf,
  savingText,
  signOf,
  type Judge,
  type Outcome,
} from "./judge.js";
import { FRESH_SEEDS, measureRealCrowd, reportRealCrowd, type RealRow } from "./crowd-real.js";
import { measureCrowd, reportCrowd } from "./crowd.js";
import { measureRecall, reportRecall } from "./recall.js";
import {
  KINDS,
  alikeInTaste,
  drawPerson,
  drawSeeker,
  engineFor,
  inventoryFor,
  makePhotoCity,
  rankingIn,
  tapPhotos,
  wordFit,
  type Kind,
  type Person,
  type PhotoCity,
} from "./users.js";

const PROCESSES = 4;
const DEFAULTS: HomeSimConfig = {
  people: 21,
  seeds: 8,
  reacting: 7,
  seed: 20261226,
  houses: 1_500,
  unseenShare: 0.05,
  reactions: 4,
  taps: 3,
  glanceSd: 0.2,
};
const BIG = { people: 98, seeds: 16 };
// How many people with the same taste judge each first answer.
const JUDGES = 8;
const AREAS = 300;
// How many quick reactions each answer has had.
const ALL_STEPS = [0, 1, 2, 4];
const SHOWN_AT_ONCE = 5;
const AREAS_FIRST = 15;
const NEAR_SHARE = 0.03;

// A word captures a taste when it puts two photos in the person's own order at least this often.
const CAPTURED = 2 / 3;

const OURS = "Matchi";
const WAYS = [OURS, "best 15 areas, then homes", "filters, then cheapest"] as const;
type Way = (typeof WAYS)[number];

type Telling = "nothing" | "word" | "word and taps";

interface PersonResult {
  kind: Kind;
  // How often their word gets two photos in the right order. Null when they said none.
  wordFit: number | null;
  // The first answer to the same person, by what they told us about their taste.
  first: Record<Telling, Outcome>;
  fitting: number;
  budgetYen: number;
  // One entry for most people; those who go on to react to homes have one for every step.
  steps: Record<Way, Outcome>[];
  calibration: CalibrationSample[];
}

const firstPickable = (order: readonly Place[]): Place[] =>
  order.filter((place) => place.gate === null).slice(0, PICKS);

function cheapestFirst({ order, scene }: Ranking): Place[] {
  const { start, position, group } = scene.units;
  const monthly = (u: number): number =>
    mean((group[u] ?? [position[u]!]).map((p) => scene.screened.monthlyYen[p]!));
  return order
    .map((place) => {
      let unit = start[place.building]!;
      for (let u = unit + 1; u < start[place.building + 1]!; u++) {
        if (monthly(u) < monthly(unit)) unit = u;
      }
      return { place: { ...place, unit }, yen: monthly(unit) };
    })
    .sort((a, b) => a.yen - b.yen)
    .map(({ place }) => place);
}

// Homes in the areas the area engine likes best, in our own order, then the rest by price.
function areasFirst(engine: Engine, ranking: Ranking, cheapest: readonly Place[]): Place[] {
  const liked = new Set(engine.recommend(AREAS_FIRST).shortlist.map((area) => area.localityId));
  const { catalog } = ranking.scene.search;
  const { locality } = catalog.houses.numbers;
  const inside = (place: Place): boolean =>
    liked.has(catalog.localityIds[locality[houseOfUnit(ranking.scene, place.unit)]!]!);
  const first = ranking.order.filter(inside);
  const taken = new Set(first.map((place) => place.building));
  return [...first, ...cheapest.filter((place) => !taken.has(place.building))];
}

interface Talk {
  engine: Engine;
  seen: Set<number>;
  favourite: Place | null;
  random: ReturnType<typeof createRandom>;
}

// They take the best of what is on screen: the one they liked so far and the next homes in the
// list. One time in ten they tap anything.
function react(talk: Talk, judge: Judge, budgetYen: number): void {
  const { engine, seen, random } = talk;
  const { ranking, worth } = judge;
  const kept = talk.favourite && ranking.placeOf.get(talk.favourite.building);
  const fresh = ranking.order.filter((place) => !seen.has(place.building));
  const shown = [...(kept ? [kept] : []), ...fresh].slice(0, SHOWN_AT_ONCE);
  if (shown.length < 2) return;
  for (const place of shown) seen.add(place.building);
  const choice = chooseProbit(
    shown.map((place) => worth.seen[place.unit]!),
    budgetYen,
    random,
  );
  talk.favourite = shown[choice]!;
  const vectors = shown.map((place) => vectorOfPlace(ranking, place));
  engine.observe({
    type: "choose_home",
    chosen: vectors[choice]!,
    over: vectors.filter((_, i) => i !== choice),
    strength: "normal",
    source: "tap",
  });
}

function calibrationOf(judge: Judge, top: Place, budgetYen: number): CalibrationSample {
  const { ranking, worth } = judge;
  const real = bestPerBuilding(ranking, worth.real);
  const behind = real.reduce((a, b) => Math.max(a, b)) - real[top.building]!;
  const { pNear, regretYen } = standingOf(ranking, top);
  return {
    pBest: pNear,
    topIsBest: behind <= NEAR_SHARE * budgetYen,
    riskYen: regretYen,
    realisedRegretYen: behind,
  };
}

function followPerson(
  person: Person,
  city: PhotoCity,
  inventory: HomeInventory,
  seed: number,
  config: HomeSimConfig,
  isReacting: boolean,
): PersonResult | null {
  const { unseenShare: unseen, taps, glanceSd } = config;
  const { seeker } = person;
  const { budgetYen } = seeker;
  const talkAfter = (telling: Telling): Talk => {
    const engine = engineFor(city, seeker, seed, telling !== "nothing");
    if (telling !== "nothing" && person.word) {
      engine.observe({
        ...person.word,
        type: "style_word",
        space: city.space.spaceId,
        strength: "normal",
        source: "text",
      });
    }
    if (telling === "word and taps" && taps > 0) {
      engine.observe(tapPhotos(person, city, taps, glanceSd));
    }
    return { engine, seen: new Set(), favourite: null, random: createRandom(seed) };
  };
  const judges = [person, ...alikeInTaste(person, JUDGES - 1)];
  // Friends are paired by what the engine believes, so every ranking has units of its own.
  const rank = ({ engine }: Talk): Ranking => rankingIn(engine, inventory);
  const judgedBy = (who: readonly Person[], ranking: Ranking): Judge[] =>
    who.map((one) => judgeFor(one, city, ranking, unseen));
  const outcomeFor = (judged: readonly Judge[], picks: Place[], order: readonly Place[]): Outcome =>
    averageOutcome(judged.map((judge) => outcomeOf(judge, picks, order)));
  const pickedBy = (judged: readonly Judge[]): Outcome => {
    const { ranking } = judged[0]!;
    return outcomeFor(judged, shortlistOf(ranking, PICKS), ranking.order);
  };

  const ours = talkAfter("word and taps");
  let ranking = rank(ours);
  if (firstPickable(ranking.order).length < PICKS) return null;
  const steps: PersonResult["steps"] = [];
  const calibration: CalibrationSample[] = [];
  const note = (judged: readonly Judge[]): void => {
    const cheapest = cheapestFirst(ranking);
    const byArea = areasFirst(ours.engine, ranking, cheapest);
    steps.push({
      [OURS]: pickedBy(judged),
      "best 15 areas, then homes": outcomeFor(judged, firstPickable(byArea), byArea),
      "filters, then cheapest": outcomeFor(judged, firstPickable(cheapest), cheapest),
    });
    const top = shortlistOf(ranking, 1)[0]!;
    calibration.push(calibrationOf(judged[0]!, top, budgetYen));
  };
  let judged = judgedBy(judges, ranking);
  note(judged);
  const first: PersonResult["first"] = {
    nothing: pickedBy(judgedBy(judges, rank(talkAfter("nothing")))),
    word: pickedBy(judgedBy(judges, rank(talkAfter("word")))),
    "word and taps": pickedBy(judged),
  };
  for (let reactions = 1; isReacting && reactions <= config.reactions; reactions++) {
    react(ours, judged[0]!, budgetYen);
    ranking = rank(ours);
    judged = judgedBy([person], ranking);
    if (ALL_STEPS.includes(reactions)) note(judged);
  }
  return {
    kind: seeker.kind,
    wordFit: wordFit(person, city),
    first,
    fitting: ranking.order.length,
    budgetYen,
    steps,
    calibration,
  };
}

function simulateSeed(config: HomeSimConfig, seed: number): PersonResult[] {
  const city = makePhotoCity({ houses: config.houses, areas: AREAS, seed });
  const random = createRandom(seed + 1);
  const results: PersonResult[] = [];
  for (let p = 0; p < config.people; p++) {
    const seeker = drawSeeker(random, city, KINDS[p % KINDS.length]!);
    const person = drawPerson(random, city, seeker);
    const inventory = inventoryFor(city, seeker);
    const result = followPerson(
      person,
      city,
      inventory,
      seed + 10 * p,
      config,
      p < config.reacting,
    );
    if (result) results.push(result);
  }
  return results;
}

const percent = (share: number): string => `${(100 * share).toFixed(0)}%`;

function reportTaste(people: readonly PersonResult[], seed: number): void {
  const isCaptured = ({ wordFit: fit }: PersonResult): boolean => fit !== null && fit >= CAPTURED;
  const groups: [string, readonly PersonResult[]][] = [
    ["everyone", people],
    ["the word captures it", people.filter(isCaptured)],
    ["the word misses it", people.filter((p) => p.wordFit !== null && !isCaptured(p))],
    ["had no word for it", people.filter((p) => p.wordFit === null)],
    ["missed or no word", people.filter((p) => !isCaptured(p))],
  ];
  const measures: [string, (outcome: Outcome) => number][] = [
    ["best of 3", (outcome) => outcome.bestOfPicks],
    ["top pick", (outcome) => outcome.topPick],
    ["average of first 10", (outcome) => outcome.firstTen],
    ["looks liked, points", (outcome) => -100 * outcome.liking],
  ];
  const comparisons: [string, Telling, Telling][] = [
    ["A word, against nothing", "nothing", "word"],
    ["Photo taps, against the word alone", "word", "word and taps"],
    ["Word and taps, against nothing", "nothing", "word and taps"],
  ];
  console.log(
    "\nWhat knowing their taste saves on the first answer, yen a month (90% interval)." +
      `\nA word captures a taste when it orders at least ${percent(CAPTURED)} of photo pairs as they would.` +
      "\nThe last column is how many more reference photos they'd like less than the first ten homes, out of 100." +
      "\n+ better, - worse, blank: this many people can't tell.",
  );
  const width = 26;
  for (const [name, before, after] of comparisons) {
    const titles = measures.map(([measure]) => measure.padEnd(width)).join("");
    console.log(`\n${name.padEnd(36)}people  ${titles}`);
    for (const [group, of] of groups) {
      if (of.length === 0) continue;
      const cells = measures.map(([, value]) => {
        const gaps = of.map(({ first }) => value(first[before]) - value(first[after]));
        const saving = savingOf(gaps, seed);
        return `${savingText(saving)} ${signOf(saving)}`.padEnd(width);
      });
      console.log(`  ${group.padEnd(34)}${String(of.length).padStart(6)}  ${cells.join("")}`);
    }
  }
}

function report(seeds: readonly PersonResult[][], config: HomeSimConfig) {
  const people = seeds.flat();
  const steps = ALL_STEPS.filter((step) => step <= config.reactions);
  const asked = config.people * config.seeds;
  console.log(
    `${String(people.length)} people, ${String(config.seeds)} cities of ${String(config.houses)} houses; ` +
      `${String(asked - people.length)} left out with fewer than ${String(PICKS)} homes to pick from. ` +
      `Homes that fit: ${quantile(
        people.map((p) => p.fitting),
        0.5,
      ).toFixed(0)} (middle person). ` +
      `Each says a word about style if they have one and taps ${String(config.taps)} of 12 photos.`,
  );
  const at = (s: number, from: readonly PersonResult[] = people): PersonResult[] =>
    from.filter((person) => person.steps.length > s);
  const regretAt = (step: number, way: Way, of: readonly PersonResult[]): number =>
    mean(at(step, of).map((person) => person.steps[step]![way].bestOfPicks));
  steps.forEach((reactions, s) => {
    console.log(
      `\nAfter ${String(reactions)} reactions, yen a month behind their own best home (${String(at(s).length)} people)`,
    );
    console.log(`${"".padEnd(28)}best of 3   top pick   in top 3  in first 20`);
    for (const way of WAYS) {
      const of = at(s).map((person) => person.steps[s]![way]);
      console.log(
        way.padEnd(28) +
          regretAt(s, way, people).toFixed(0).padStart(9) +
          mean(of.map((o) => o.topPick))
            .toFixed(0)
            .padStart(11) +
          percent(mean(of.map((o) => o.inPicks))).padStart(11) +
          percent(mean(of.map((o) => o.inFirstPage))).padStart(13),
      );
    }
  });
  const last = steps.length - 1;
  console.log("\nWhat Matchi saves each person against the other ways, yen a month (90% interval)");
  for (const way of WAYS) {
    if (way === OURS) continue;
    const saved = steps.map((_, s) =>
      savingOf(
        at(s).map(({ steps: all }) => all[s]![way].bestOfPicks - all[s]![OURS].bestOfPicks),
        config.seed,
      ),
    );
    const cells = saved.map((saving, s) => `${String(steps[s]!)}: ${savingText(saving)}`);
    console.log(
      `${way.padEnd(28)}${cells.join("   ")}   ${signOf(saved[last]!) === "+" ? "" : "NOT SHOWN TO BE BETTER"}`,
    );
  }
  reportTaste(people, config.seed);
  console.log(
    "\nBy kind of person: best of 3 at first, and after the last reaction (fewer people)",
  );
  for (const kind of KINDS) {
    const of = people.filter((person) => person.kind === kind);
    if (of.length === 0) continue;
    console.log(
      `${kind.padEnd(28)}${String(of.length).padStart(4)}${regretAt(0, OURS, of).toFixed(0).padStart(8)}${regretAt(last, OURS, of).toFixed(0).padStart(8)}`,
    );
  }
  const calibration = calibrate(people.flatMap((person) => person.calibration));
  console.log(`\n"Within 3% of the best": said against true, error ${calibration.ece.toFixed(3)}`);
  for (const bin of calibration.pBestBins) {
    if (bin.n === 0) continue;
    console.log(
      `  said ${percent(bin.meanPBest).padStart(4)}  true ${percent(bin.hitRate).padStart(4)}  (${String(bin.n)})`,
    );
  }
  const measured: Measured = {
    firstYen: regretAt(0, OURS, people),
    regretYen: regretAt(last, OURS, people),
    ece: calibration.ece,
    tasteGainLow: savingOf(
      people.map(({ first }) => 100 * (first["word and taps"].liking - first.nothing.liking)),
      config.seed,
    ).low,
  };
  const others = Object.fromEntries(
    WAYS.filter((way) => way !== OURS).map((way) => [
      way,
      { firstYen: regretAt(0, way, people), regretYen: regretAt(last, way, people) },
    ]),
  );
  return { measured, others };
}

function runCities(config: HomeSimConfig, part: Part): PersonResult[][] {
  return Array.from({ length: config.seeds }, (_, s) => s)
    .filter((s) => inPart(part, s))
    .map((s) => simulateSeed(config, config.seed + s));
}

async function simulatePeople(argv: readonly string[], part: Part | null): Promise<void> {
  const baseline = argv.includes("--check-baseline") ? readBaseline() : null;
  const setting = (flag: string, usual: number): number =>
    Number(parseFlagValue(argv, flag) ?? usual);
  const size = argv.includes("--big") ? BIG : DEFAULTS;
  const config: HomeSimConfig = baseline?.config ?? {
    people: setting("--people", size.people),
    seeds: setting("--seeds", size.seeds),
    reacting: setting("--reacting", DEFAULTS.reacting),
    taps: setting("--taps", DEFAULTS.taps),
    glanceSd: setting("--glance", DEFAULTS.glanceSd),
    seed: setting("--seed", DEFAULTS.seed),
    houses: setting("--houses", DEFAULTS.houses),
    unseenShare: setting("--unseen", DEFAULTS.unseenShare),
    reactions: setting("--reactions", DEFAULTS.reactions),
  };
  if (part) return sendPart(runCities(config, part));
  const { measured, others } = report(await runInParts<PersonResult[]>(PROCESSES), config);
  if (argv.includes("--write-baseline")) writeBaseline(config, measured, others);
  if (!baseline) return;
  const failures = failuresAgainst(baseline, measured, others);
  finish("Baseline check", failures);
}

function finish(name: string, failures: readonly string[]): void {
  console.log(
    failures.length === 0 ? `\n${name}: PASS` : `\n${name}: FAIL\n  ${failures.join("\n  ")}`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const part = currentPart();
  const seed = Number(parseFlagValue(argv, "--seed") ?? DEFAULTS.seed);
  if (argv.includes("--recall")) {
    if (part) return sendPart(measureRecall(seed, part));
    const cities = await runInParts<ReturnType<typeof measureRecall>[number]>(PROCESSES);
    return finish("Recall", reportRecall(cities.flat()));
  }
  if (argv.includes("--crowd") && argv.includes("--real")) {
    assertLocalDatabaseUrl(process.env["DATABASE_URL"]);
    const seeds = (parseFlagValue(argv, "--fresh") ?? FRESH_SEEDS).split(",");
    if (part) return withPool(async (pool) => sendPart(await measureRealCrowd(pool, part, seeds)));
    return finish("Crowd", reportRealCrowd(await runInParts<RealRow | null>(PROCESSES)));
  }
  if (argv.includes("--crowd")) {
    if (part) return sendPart(measureCrowd(seed, part));
    const cities = await runInParts<ReturnType<typeof measureCrowd>[number]>(PROCESSES);
    return finish("Crowd", reportCrowd(cities));
  }
  return simulatePeople(argv, part);
}

runIfMain(import.meta.url, main, "message-only");
