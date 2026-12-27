import { FACTS, FACT_KEYS, type FactKey } from "../../contracts/facts.js";
import { DEFAULTS } from "../defaults.js";
import { itemEpsilon } from "../belief.js";
import { timeTradeoffProbe, valueAfterAnswer } from "../questions.js";
import {
  LAMBDA_B_INDEX,
  SAVING_INDEX,
  type Evidence,
  type HomeQuestion,
  type UtilityMatrix,
} from "../types.js";
import { bestExpectedUtility, expectedUtility, utilityMatrix } from "../utility.js";
import { SHARE_HOUSE, YES } from "./inventory.js";
import {
  PICKS,
  houseIdOf,
  isRiskLow,
  pickableColumns,
  roomOfPlace,
  shortlistOf,
  vectorOfPlace,
  type Place,
  type Ranking,
} from "./recommend.js";
import { newPricer, priceRoom } from "./screen.js";
import { statedWords, tapsIn } from "./taste-learn.js";
import { TAPS_TO_LEARN, averageLikedShare, readTaste, standing, type Look } from "./taste.js";
import { MISS_SHARE, PARAM } from "./units.js";
import { askedOf, factReader, fitOf } from "./wishes.js";

const COMPARED = 60;
const PAIR_POOL = 6;
const MANY_HOMES = 300;
const KINDS_SEEN_IN = 10;
const TAP = { strength: "normal", source: "tap" } as const;
// How often someone turns out to need one given thing they did not mention. A guess: a person has a
// few such needs among some eighty facts.
const NEEDS_IT = 0.05;
const STAYS = [3, 6, 12, 24] as const;
// With photos read for fewer of the first homes than this, knowing their taste would mostly move the
// few that have them.
const FIRST_SHOWN = 20;
const PHOTOS_NEEDED = 5;

interface Valued {
  question: HomeQuestion;
  evoiYen: number;
}

interface Pool {
  ranking: Ranking;
  places: Place[];
  // Only these places' columns, side by side.
  free: UtilityMatrix;
  columns: number[];
  expected: Float64Array;
  nowYen: number;
}

function poolOf(ranking: Ranking): Pool {
  const { free, scene, columns, placeOf } = ranking;
  const { weights, n } = scene.search.belief;
  const pickable = pickableColumns(ranking)
    .sort((a, b) => placeOf.get(columns[a]!)!.rank - placeOf.get(columns[b]!)!.rank)
    .slice(0, COMPARED);
  const u = new Float32Array(n * pickable.length);
  for (let i = 0, at = 0; i < n; i++) {
    const row = i * free.nAreas;
    for (let c = 0; c < pickable.length; c++) u[at++] = free.u[row + pickable[c]!]!;
  }
  const close = utilityMatrix(u, n, pickable.length);
  const all = pickable.map((_, c) => c);
  return {
    ranking,
    places: pickable.map((c) => placeOf.get(columns[c]!)!),
    free: close,
    columns: all,
    expected: expectedUtility(close, weights, all),
    nowYen: bestExpectedUtility(close, weights, all),
  };
}

function valueOf({ ranking, free, columns, nowYen }: Pool, answers: readonly Evidence[]): number {
  const { belief, ctx, profile } = ranking.scene.search;
  const after = valueAfterAnswer(answers, belief, free, ctx, profile, columns);
  return Math.max(0, after - nowYen);
}

const pairKey = (a: string, b: string): string => [a, b].sort().join("|");

function pairQuestions(pool: Pool): Valued[] {
  const { ranking } = pool;
  const asked = new Set<string>();
  for (const item of ranking.scene.search.log) {
    if (item.type !== "choose_home") continue;
    for (const other of item.over) asked.add(pairKey(item.chosen.house, other.house));
  }
  // The picks too: they may differ in the very thing worth asking about.
  const picks = shortlistOf(ranking, PICKS);
  const top = pool.places.filter((place, at) => at < PAIR_POOL || picks.includes(place));
  const questions: Valued[] = [];
  top.forEach((first, at) => {
    for (const second of top.slice(at + 1)) {
      const a = houseIdOf(ranking, first);
      const b = houseIdOf(ranking, second);
      if (asked.has(pairKey(a, b))) continue;
      const ofA = vectorOfPlace(ranking, first);
      const ofB = vectorOfPlace(ranking, second);
      const evoiYen = valueOf(pool, [
        { ...TAP, type: "choose_home", chosen: ofA, over: [ofB] },
        { ...TAP, type: "choose_home", chosen: ofB, over: [ofA] },
      ]);
      questions.push({ question: { kind: "home_pair", a, b, evoiYen }, evoiYen });
    }
  });
  return questions;
}

function timeQuestion(pool: Pool): Valued[] {
  const { belief, profile } = pool.ranking.scene.search;
  const probe = timeTradeoffProbe(belief, profile);
  if (!probe) return [];
  const evoiYen = valueOf(pool, probe.answers);
  const question = probe.question(evoiYen);
  return question.kind === "time_tradeoff" ? [{ question, evoiYen }] : [];
}

// Which wish would narrow a long list for the better: what it would cost to learn too late that
// the person needs something today's best home does not have.
function narrowQuestion(pool: Pool): Valued[] {
  const { ranking, places, expected, nowYen } = pool;
  const { search } = ranking.scene;
  if (ranking.order.length <= MANY_HOMES) return [];
  const wished = new Set(search.wishes.all.map(({ wish }) => wish.fact));
  const missYen = MISS_SHARE * search.belief.scale;
  let best: { fact: FactKey; evoiYen: number } | null = null;
  for (const fact of FACT_KEYS) {
    const { group, kind } = FACTS[fact];
    if (kind !== "boolean" || group === "rule" || group === "contract" || wished.has(fact))
      continue;
    const asked = askedOf(search.catalog, { fact, strength: "must" });
    let bestWith = -Infinity;
    let bestAnyway = -Infinity;
    places.forEach((place, at) => {
      const room = roomOfPlace(ranking, place);
      const { p } = fitOf(asked, search.catalog.roomHouse[room]!, room, search.thisYear);
      bestAnyway = Math.max(bestAnyway, expected[at]! - (at === 0 ? missYen * (1 - p) : Infinity));
      bestWith = Math.max(bestWith, expected[at]! - missYen * (1 - p));
    });
    const evoiYen = NEEDS_IT * Math.max(0, bestWith - bestAnyway);
    if (Number.isFinite(nowYen) && evoiYen > (best?.evoiYen ?? 0)) best = { fact, evoiYen };
  }
  if (!best) return [];
  const { fact, evoiYen } = best;
  const read = factReader(search.catalog, fact);
  const left = ranking.order.filter((place) => {
    const room = roomOfPlace(ranking, place);
    return read(search.catalog.roomHouse[room]!, room) === YES;
  }).length;
  return [{ question: { kind: "narrow", fact, left, evoiYen }, evoiYen }];
}

// What choosing now would lose on average if the stay turned out to be 3, 6, 12 or 24 months.
function stayQuestion(pool: Pool): Valued[] {
  const { ranking, places, expected } = pool;
  const { scene, person } = ranking;
  const { search, units, screened, budgetYen } = scene;
  if (!search.monthsAssumed || places.length < 2) return [];
  const { theta } = person;
  const worth = (monthly: number, once: number): number =>
    theta[SAVING_INDEX]! * Math.max(0, budgetYen - monthly) -
    theta[LAMBDA_B_INDEX]! * Math.max(0, monthly - budgetYen) -
    once;
  let lost = 0;
  for (const months of STAYS) {
    const pricer = newPricer({ ...search, months });
    const values = places.map(({ unit }, at) => {
      const positions = units.group[unit] ?? [units.position[unit]!];
      let monthly = 0;
      let once = 0;
      for (const p of positions) {
        priceRoom(search, screened.rooms[p]!, pricer);
        const { price, extra, terms } = pricer;
        const share = search.party.unit / terms.sharedBy / positions.length;
        monthly += price.monthlyYen * share;
        once += (price.sunkYen / months + extra.monthlyMeanYen) * share;
      }
      const now = worth(
        budgetYen - units.savedYen[unit]! + units.overYen[unit]!,
        units.onceYen[unit]!,
      );
      return expected[at]! - now + worth(monthly, once);
    });
    lost += (Math.max(...values) - values[0]!) / STAYS.length;
  }
  return [{ question: { kind: "home_fact", missing: "stay_months" }, evoiYen: lost }];
}

const lookOf = ({ ranking }: Pool, place: Place): Look => ranking.scene.units.look[place.unit]!;

function areLooksKnown({ ranking }: Pool): boolean {
  const { order, scene } = ranking;
  if (!scene.taste) return false;
  const shown = order.slice(0, FIRST_SHOWN);
  return shown.filter(({ unit }) => scene.units.look[unit]?.z).length >= PHOTOS_NEEDED;
}

const isTasteKnown = (log: Ranking["scene"]["search"]["log"]): boolean =>
  statedWords(log).length > 0 || tapsIn(log) >= TAPS_TO_LEARN;

// What a word would change: the best home after each word they might say, against the best home
// chosen without hearing it.
function wordsQuestion(pool: Pool): Valued[] {
  const { places, expected, ranking } = pool;
  const { search } = ranking.scene;
  const { space, log, seed } = search;
  if (!space || isTasteKnown(log) || !areLooksKnown(pool)) return [];
  const weight = ranking.person.theta[PARAM.taste]!;
  const liked = places.map((place) => averageLikedShare(ranking.scene.taste!, lookOf(pool, place)));
  const answers = space.words.flatMap((word) =>
    ([1, -1] as const).map((sign) => {
      const said = {
        ...TAP,
        id: "",
        type: "style_word",
        word,
        sign,
        space: space.spaceId,
      } as const;
      const taste = readTaste(space, [...log, said], seed, 0)!;
      return places.map(
        (place, at) =>
          expected[at]! + weight * (averageLikedShare(taste, lookOf(pool, place)) - liked[at]!),
      );
    }),
  );
  if (answers.length === 0) return [];
  const unheard = places.map((_, at) => average(answers.map((values) => values[at]!)));
  const heard = average(answers.map((values) => Math.max(...values)));
  const evoiYen = Math.max(0, heard - Math.max(...unheard));
  return [{ question: { kind: "home_fact", missing: "style_words" }, evoiYen }];
}

const average = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const isSameLook = (a: ArrayLike<number>, b: ArrayLike<number>): boolean =>
  a.length === b.length && Array.from(a).every((value, k) => value === b[k]);

// Two homes near the top, to choose between by their photos alone.
function stylePairQuestions(pool: Pool): Valued[] {
  const { ranking } = pool;
  const { log } = ranking.scene.search;
  if (!isTasteKnown(log) || !areLooksKnown(pool)) return [];
  const seen = pool.places.filter((place) => lookOf(pool, place).z).slice(0, PAIR_POOL);
  const isAsked = (a: Look, b: Look): boolean =>
    log.some((item) => {
      if (item.type !== "pick_style") return false;
      const shown = [...item.chosen, ...item.rejected];
      return [a, b].every((look) => shown.some(({ z }) => isSameLook(z, look.z!)));
    });
  return seen.flatMap((first, at) =>
    seen.slice(at + 1).flatMap((second): Valued[] => {
      const [a, b] = [lookOf(pool, first), lookOf(pool, second)];
      if (isAsked(a, b)) return [];
      const evoiYen = valueOfPhotos(pool, a, b);
      const photoOf = (place: Place) => ({ photoId: null, houseId: houseIdOf(ranking, place) });
      return [
        {
          question: { kind: "style_pair", a: photoOf(first), b: photoOf(second), evoiYen },
          evoiYen,
        },
      ];
    }),
  );
}

function valueOfPhotos({ ranking, free, columns, nowYen }: Pool, a: Look, b: Look): number {
  const { belief } = ranking.scene.search;
  const taste = ranking.scene.taste!;
  const lapse = itemEpsilon(TAP);
  const takesFirst = Float64Array.from({ length: belief.n }, (_, i) => {
    const gap = taste.scales[i]! * (standing(taste, a, i) - standing(taste, b, i));
    return 1 / (1 + Math.exp(-gap));
  });
  let total = 0;
  let after = 0;
  for (const chance of [takesFirst, takesFirst.map((p) => 1 - p)]) {
    const weights = chance.map((p, i) => belief.weights[i]! * ((1 - lapse) * p + lapse));
    const odds = weights.reduce((sum, weight) => sum + weight, 0);
    const posterior = weights.map((weight) => weight / odds);
    after += odds * bestExpectedUtility(free, posterior, columns);
    total += odds;
  }
  return Math.max(0, after / total - nowYen);
}

const ABOUT_HOMES: ReadonlySet<Evidence["type"]> = new Set([
  "choose_home",
  "reject_home",
  "pick_style",
  "style_word",
]);

// An answer needs a budget, some idea of where, and how many bedrooms. Everything else is assumed.
export function missingFact(ranking: Ranking | null, search: Ranking["scene"]["search"]) {
  const { profile, log, catalog } = search;
  const { home } = profile;
  const ask = (missing: Extract<HomeQuestion, { kind: "home_fact" }>["missing"]): HomeQuestion => ({
    kind: "home_fact",
    missing,
  });
  if (!profile.budget && !home?.asCheapAsPossible) return ask("budget");
  const anyPlace =
    profile.anchors.length + (home?.places?.length ?? 0) + (home?.areas?.length ?? 0);
  if (anyPlace === 0 && log.every((item) => ABOUT_HOMES.has(item.type))) return ask("where");
  const party = home?.party;
  if (party && party.people > 1 && party.ownDoors === undefined && party.bedrooms === undefined) {
    return ask("bedrooms");
  }
  if (!ranking || (home?.types.length ?? 0) > 0) return null;
  const { kind } = catalog.houses.numbers;
  const top = ranking.order.slice(0, KINDS_SEEN_IN).map((place) => {
    return kind[catalog.roomHouse[roomOfPlace(ranking, place)]!] === SHARE_HOUSE;
  });
  return top.includes(true) && top.includes(false) ? ask("home_type") : null;
}

// Whether to ask one more thing, and what. Homes stop on what an answer could still teach: a fee
// nobody has stated would keep the usual risk high for ever.
export function askOrStopHomes(
  ranking: Ranking,
  riskYen: number,
): { shouldStop: boolean; nextQuestion: HomeQuestion | null } {
  const { search } = ranking.scene;
  if (search.conflict) {
    return { shouldStop: false, nextQuestion: { kind: "clarify_conflict", ...search.conflict } };
  }
  const missing = missingFact(ranking, search);
  if (missing) return { shouldStop: false, nextQuestion: missing };
  const isDone = search.questionsAsked >= DEFAULTS.maxQuestions || ranking.order.length < 2;
  if (isDone || isRiskLow(ranking, riskYen)) return { shouldStop: true, nextQuestion: null };

  const pool = poolOf(ranking);
  const questions = [
    ...pairQuestions(pool),
    ...timeQuestion(pool),
    ...narrowQuestion(pool),
    ...stayQuestion(pool),
    ...wordsQuestion(pool),
    ...stylePairQuestions(pool),
  ];
  const best = questions.reduce<Valued | null>(
    (top, next) => (top && top.evoiYen >= next.evoiYen ? top : next),
    null,
  );
  if (!best || best.evoiYen < DEFAULTS.minEvoiShare * search.belief.scale) {
    return { shouldStop: true, nextQuestion: null };
  }
  return { shouldStop: false, nextQuestion: best.question };
}
