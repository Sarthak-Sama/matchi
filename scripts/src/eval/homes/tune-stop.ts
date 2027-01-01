// pnpm eval:homes:stop [--people n] [--seeds n] [--seed n] [--questions 8]
// When should Matchi stop asking? Invented people answer every question it has, with the stop rule
// switched off (--no-stop in the plan). The limits are then replayed over the same talks, to find
// where one more question saves less than ¥300 a month.
import {
  C_T_INDEX,
  DEFAULTS,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  type Engine,
  type Evidence,
  type HomeQuestion,
  type Profile,
} from "@tokyo/shared";

import {
  HOMES_STOP,
  shortlistOf,
  vectorOfPlace,
  type Place,
  type Ranking,
} from "../../../../shared/dist/engine/homes/recommend.js";
import { createRandom, type Random } from "../../homes/sample/random.js";
import { parseFlagValue, runIfMain } from "../../lib/cli.js";
import { mean } from "../../lib/stats.js";
import { currentPart, inPart, runInParts, sendPart } from "../simulate/parts.js";
import { acceptsTradeoff, chooseProbit } from "../simulate/users.js";
import { PICKS, judgeFor, outcomeOf, savingOf, savingText, signOf, type Judge } from "./judge.js";
import {
  KINDS,
  drawPerson,
  drawSeeker,
  engineFor,
  inventoryFor,
  makePhotoCity,
  rankingIn,
  tapPhotos,
  timesFor,
  type Person,
  type PhotoCity,
} from "./users.js";

const PROCESSES = 4;
const USUAL = { people: 14, seeds: 8, seed: 52_000_000, questions: 8 };
const CITY = { houses: 1_500, areas: 300 };
const UNSEEN_SHARE = 0.05;
const TAPS = 3;
const GLANCE_SD = 0.2;
const WORTH_ASKING_YEN = 300;
const hoursAMonth = (minutes: number, trips: number): number =>
  ((minutes / 60) * 2 * trips * 52) / 12;

const RISK_LIMITS = [0, 0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.06, 0.1];
const WORTH_LIMITS = [0, 0.00025, 0.0005, 0.001, 0.002, 0.003, 0.005, 0.01];

interface Asked {
  kind: string;
  // A fact it can't do without, or two answers that clash. The limits don't apply to these.
  isForced: boolean;
  // What the engine thought it would save, as a share of budget. Null where it does not say.
  worthShare: number | null;
}

interface Moment {
  riskShare: number;
  // Yen a month the best of the picks falls short, and the average of the first ten homes.
  regretYen: number;
  firstTenYen: number;
  next: Asked | null;
}
type TalkLog = Moment[];

const nameOf = (question: HomeQuestion): string =>
  question.kind === "home_fact" ? question.missing : question.kind;

function askedAs(question: HomeQuestion, budgetYen: number): Asked {
  const isForced =
    question.kind === "clarify_conflict" ||
    (question.kind === "home_fact" && !["style_words", "stay_months"].includes(question.missing));
  return {
    kind: nameOf(question),
    isForced,
    worthShare: "evoiYen" in question ? question.evoiYen / budgetYen : null,
  };
}

interface Talk {
  person: Person;
  city: PhotoCity;
  engine: Engine;
  random: Random;
  profile: Profile;
  // How far apart the two sides of an answer really were, for when two answers clash.
  gapOf: Map<string, number>;
}

function say(talk: Talk, evidence: Evidence, gapYen = Infinity): void {
  const result = talk.engine.observe(evidence);
  if (!result.ok) throw new Error(`Not understood: ${result.error.message}`);
  talk.gapOf.set(result.id, gapYen);
}

const ANSWER = { strength: "normal", source: "tap", answersQuestion: true } as const;

function placeOf(ranking: Ranking, houseId: string): Place {
  const { search } = ranking.scene;
  const building = search.buildings.ofHouse[search.catalog.houseIndex.get(houseId)!]!;
  return ranking.placeOf.get(building)!;
}

function choosePhoto(talk: Talk, judge: Judge, houses: readonly string[]): void {
  const { person, random, city } = talk;
  const { ranking, worth } = judge;
  const seen = houses.map((houseId) => {
    const place = placeOf(ranking, houseId);
    const liking = worth.liking[place.unit]!;
    const { z, words } = vectorOfPlace(ranking, place).look!;
    return {
      ref: { photo: `home:${houseId}`, z, words },
      liking,
      atAGlance: liking + GLANCE_SD * random.normal(),
    };
  });
  const [chosen, rejected] = seen.sort((a, b) => b.atAGlance - a.atAGlance);
  say(
    talk,
    {
      ...ANSWER,
      type: "pick_style",
      space: city.space.spaceId,
      chosen: [chosen!.ref],
      rejected: [rejected!.ref],
    },
    person.yenFor.looks * (chosen!.liking - rejected!.liking),
  );
}

function chooseHome(talk: Talk, judge: Judge, houses: readonly string[]): void {
  const { ranking, worth } = judge;
  const places = houses.map((houseId) => placeOf(ranking, houseId));
  const values = places.map(({ unit }) => worth.seen[unit]!);
  const at = chooseProbit(values, talk.person.seeker.budgetYen, talk.random);
  const vectors = places.map((place) => vectorOfPlace(ranking, place));
  say(
    talk,
    { ...ANSWER, type: "choose_home", chosen: vectors[at]!, over: [vectors[1 - at]!] },
    values[at]! - values[1 - at]!,
  );
}

function answer(talk: Talk, question: HomeQuestion, judge: Judge): void {
  const { person, engine, random, city } = talk;
  const { seeker } = person;
  switch (question.kind) {
    case "home_pair":
      return chooseHome(talk, judge, [question.a, question.b]);
    case "style_pair":
      return choosePhoto(talk, judge, [question.a.houseId!, question.b.houseId!]);
    case "time_tradeoff": {
      const { yen, minutes } = question;
      const hours = hoursAMonth(minutes, seeker.profile.anchors[0]!.tripsPerWeek);
      const accept = acceptsTradeoff(
        { theta: [...person.theta] },
        yen,
        hours,
        seeker.budgetYen,
        random,
      );
      const gap = person.theta[C_T_INDEX]! * hours - yen;
      return say(
        talk,
        { ...ANSWER, type: "time_tradeoff", yen, minutes, accept },
        accept ? gap : -gap,
      );
    }
    case "narrow": {
      // They have already named every wish they have, so this one is only nice to have.
      const { home } = talk.profile;
      const wishes = [...(home?.wishes ?? []), { fact: question.fact, strength: "want" as const }];
      talk.profile = { ...talk.profile, home: { ...home!, wishes } };
      engine.setProfile(talk.profile, timesFor(city, seeker));
      return;
    }
    case "clarify_conflict": {
      const { itemId, conflictsWith } = question;
      const gap = (id: string): number => talk.gapOf.get(id) ?? Infinity;
      return engine.removeEvidence(gap(itemId) < gap(conflictsWith) ? itemId : conflictsWith);
    }
    case "home_fact":
      if (question.missing !== "style_words") break;
      // Who has no words for it taps the photo grid instead.
      return say(talk, {
        ...tapPhotos(person, city, TAPS, GLANCE_SD),
        answersQuestion: true,
      });
  }
  throw new Error(`Nobody can answer ${nameOf(question)}`);
}

// Who has no destination says what matters around the home instead.
function sayWhatMatters(talk: Talk): void {
  const { person } = talk;
  if (person.seeker.profile.anchors.length > 0) return;
  const amounts = FEATURE_KEYS.map((feature, j) => ({
    feature,
    amount: person.theta[FEATURE_OFFSET + j]!,
  }));
  amounts.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  for (const { feature, amount } of amounts.slice(0, 2)) {
    say(talk, {
      type: "direction",
      feature,
      sign: amount > 0 ? 1 : -1,
      strength: "normal",
      source: "text",
    });
  }
}

function talkWith(person: Person, city: PhotoCity, seed: number, most: number): TalkLog | null {
  const { seeker } = person;
  const inventory = inventoryFor(city, seeker);
  const talk: Talk = {
    person,
    city,
    engine: engineFor(city, seeker, seed),
    random: createRandom(seed),
    profile: seeker.profile,
    gapOf: new Map(),
  };
  sayWhatMatters(talk);
  if (person.word) {
    say(talk, {
      ...person.word,
      type: "style_word",
      space: city.space.spaceId,
      strength: "normal",
      source: "text",
    });
  }
  const log: TalkLog = [];
  while (log.length <= most) {
    const ranking = rankingIn(talk.engine, inventory);
    const picks = shortlistOf(ranking, PICKS);
    if (picks.length < PICKS) return null;
    const judge = judgeFor(person, city, ranking, UNSEEN_SHARE);
    const { bestOfPicks, firstTen } = outcomeOf(judge, picks, ranking.order);
    const { riskYen, nextQuestion } = talk.engine.homes(inventory).recommend(PICKS);
    log.push({
      riskShare: riskYen / seeker.budgetYen,
      regretYen: bestOfPicks,
      firstTenYen: firstTen,
      next: nextQuestion && askedAs(nextQuestion, seeker.budgetYen),
    });
    if (!nextQuestion || log.length > most) break;
    answer(talk, nextQuestion, judge);
  }
  return log;
}

// Anything goes, so every talk runs to the end.
function switchOffStopRule(): void {
  HOMES_STOP.riskShare = 0;
  Object.assign(DEFAULTS, { minEvoiShare: -1, maxQuestions: Infinity });
}

function talksIn(city: number, sizes: typeof USUAL): TalkLog[] {
  const seed = sizes.seed + city;
  const photoCity = makePhotoCity({ ...CITY, seed });
  const random = createRandom(seed + 1);
  return Array.from({ length: sizes.people }, (_, p) => {
    const drawn = drawSeeker(random, photoCity, KINDS[p % KINDS.length]!);
    const home = drawn.profile.home!;
    // Saying "any kind of home" up front leaves only questions about taste and trade-offs.
    const types =
      home.types.length > 0 ? home.types : (["share_house", "apartment", "house"] as const);
    const seeker = {
      ...drawn,
      profile: { ...drawn.profile, home: { ...home, types: [...types] } },
    };
    const person = drawPerson(random, photoCity, seeker);
    return talkWith(person, photoCity, seed + 10 * p, sizes.questions);
  }).filter((log) => log !== null);
}

interface Limits {
  risk: number;
  worth: number;
  most: number;
}

// Where a talk would have ended under these limits.
function endOf(log: TalkLog, { risk, worth, most }: Limits): number {
  const end = log.findIndex(({ riskShare, next }, at) => {
    if (next === null || at === log.length - 1) return true;
    if (next.isForced) return false;
    return at >= most || riskShare < risk || (next.worthShare !== null && next.worthShare < worth);
  });
  return end < 0 ? log.length - 1 : end;
}

const percentOf = (part: number): string => `${(100 * part).toFixed(2)}%`;
const columns = (cells: readonly string[], width = 25): string =>
  cells.map((cell, i) => cell.padEnd(i === 0 ? 20 : width)).join("");

function reportSteps(logs: readonly TalkLog[], most: number, seed: number): void {
  console.log(
    "What each question saves, yen a month (90% interval), when everybody answers all of them",
  );
  console.log(
    columns(["question", "best of 3 after it", "saves, best of 3", "saves, first 10 homes"]),
  );
  for (let q = 1; q <= most; q++) {
    const asked = logs.filter((log) => log.length > q);
    if (asked.length === 0) break;
    const savedBy = (value: (moment: Moment) => number): string =>
      savingText(
        savingOf(
          asked.map((log) => value(log[q - 1]!) - value(log[q]!)),
          seed,
        ),
      );
    console.log(
      columns([
        `${String(q)} (${String(asked.length)} people)`,
        mean(asked.map((log) => log[q]!.regretYen)).toFixed(0),
        savedBy((moment) => moment.regretYen),
        savedBy((moment) => moment.firstTenYen),
      ]),
    );
  }
  console.log("\nBy kind of question");
  const steps = logs.flatMap((log) =>
    log.slice(1).map((after, at) => ({ before: log[at]!, after, asked: log[at]!.next! })),
  );
  for (const kind of new Set(steps.map(({ asked }) => asked.kind))) {
    const of = steps.filter(({ asked }) => asked.kind === kind);
    const best = savingOf(
      of.map(({ before, after }) => before.regretYen - after.regretYen),
      seed,
    );
    const ten = savingOf(
      of.map(({ before, after }) => before.firstTenYen - after.firstTenYen),
      seed,
    );
    console.log(columns([kind, `${String(of.length)} asked`, savingText(best), savingText(ten)]));
  }
}

// What a limit costs in all: yen still lost, plus ¥300 for every question it took.
function reportLimits(
  logs: readonly TalkLog[],
  title: string,
  limits: readonly Limits[],
  nameOfLimit: (limits: Limits) => string,
  seed: number,
): void {
  console.log(`\n${title}`);
  console.log(
    columns([
      "limit",
      "questions asked",
      "best of 3",
      "+ ¥300 a question",
      "each question the last limit",
    ]) +
      "\n" +
      columns(["", "", "", "", "asked and this doesn't, saved"]),
  );
  let before: number[] | null = null;
  for (const limit of limits) {
    const ends = logs.map((log) => endOf(log, limit));
    const regret = mean(logs.map((log, i) => log[ends[i]!]!.regretYen));
    const questions = mean(ends);
    const previous = before;
    let saved = "";
    if (previous) {
      const fewer = mean(ends.map((end, i) => previous[i]! - end));
      const cost = savingOf(
        logs.map((log, i) => log[ends[i]!]!.regretYen - log[previous[i]!]!.regretYen),
        seed,
      );
      if (fewer > 0) {
        const each = { yen: cost.yen / fewer, low: cost.low / fewer, high: cost.high / fewer };
        saved = `${savingText(each)} ${signOf(each)}`;
      }
    }
    console.log(
      columns([
        nameOfLimit(limit),
        questions.toFixed(2),
        regret.toFixed(0),
        (regret + WORTH_ASKING_YEN * questions).toFixed(0),
        saved,
      ]),
    );
    before = ends;
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const now = {
    risk: HOMES_STOP.riskShare,
    worth: DEFAULTS.minEvoiShare,
    most: DEFAULTS.maxQuestions,
  };
  const setting = (name: keyof typeof USUAL): number =>
    Number(parseFlagValue(argv, `--${name}`) ?? USUAL[name]);
  const sizes = {
    people: setting("people"),
    seeds: setting("seeds"),
    seed: setting("seed"),
    questions: setting("questions"),
  };
  const part = currentPart();
  if (part) {
    switchOffStopRule();
    const cities = Array.from({ length: sizes.seeds }, (_, city) => city);
    return sendPart(
      cities.filter((city) => inPart(part, city)).map((city) => talksIn(city, sizes)),
    );
  }
  const logs = (await runInParts<TalkLog[]>(PROCESSES)).flat();
  console.log(
    `${String(logs.length)} people in ${String(sizes.seeds)} cities, up to ${String(sizes.questions)} questions each. ` +
      `Today's limits: risk ${percentOf(now.risk)} of budget, a question worth ${percentOf(now.worth)}, at most ${String(now.most)}.\n`,
  );
  reportSteps(logs, sizes.questions, sizes.seed);
  reportLimits(
    logs,
    `Stop when what they could still teach is under this share of budget (now ${percentOf(now.risk)})`,
    RISK_LIMITS.map((risk) => ({ ...now, risk })),
    ({ risk }) => percentOf(risk),
    sizes.seed,
  );
  reportLimits(
    logs,
    `Stop when the best question is worth under this share of budget (now ${percentOf(now.worth)})`,
    WORTH_LIMITS.map((worth) => ({ ...now, worth })),
    ({ worth }) => percentOf(worth),
    sizes.seed,
  );
  reportLimits(
    logs,
    `Stop after this many questions (now ${String(now.most)})`,
    Array.from({ length: sizes.questions + 1 }, (_, i) => ({ ...now, most: sizes.questions - i })),
    ({ most }) => String(most),
    sizes.seed,
  );
}

runIfMain(import.meta.url, main, "message-only");
