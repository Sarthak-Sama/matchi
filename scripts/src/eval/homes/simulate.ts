// pnpm eval:homes [--check-baseline | --write-baseline] [--people n] [--seeds n] [--unseen 0.05]
//   [--reactions 4]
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
import { bootstrapMeans, interval95, mean, quantile } from "../../lib/stats.js";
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
import { FRESH_SEEDS, measureRealCrowd, reportRealCrowd, type RealRow } from "./crowd-real.js";
import { measureCrowd, reportCrowd } from "./crowd.js";
import { measureRecall, reportRecall } from "./recall.js";
import {
  KINDS,
  drawPerson,
  drawSeeker,
  engineFor,
  inventoryFor,
  makePhotoCity,
  rankingIn,
  worthOf,
  type Kind,
  type Person,
  type PhotoCity,
  type Worth,
} from "./users.js";

const PROCESSES = 3;
const DEFAULTS: HomeSimConfig = {
  people: 21,
  seeds: 3,
  seed: 20261226,
  houses: 1_500,
  unseenShare: 0.05,
  reactions: 4,
};
const AREAS = 300;
// How many quick reactions each answer has had.
const ALL_STEPS = [0, 1, 2, 4];
const SHOWN_AT_ONCE = 5;
const PICKS = 3;
const FIRST_PAGE = 20;
const AREAS_FIRST = 15;
const NEAR_SHARE = 0.03;

const OURS = "Matchi";
const WAYS = [OURS, "no taste", "best 15 areas, then homes", "filters, then cheapest"] as const;
type Way = (typeof WAYS)[number];

interface Outcome {
  // Yen a month behind the person's own best pickable home.
  topPick: number;
  bestOfPicks: number;
  inPicks: boolean;
  inFirstPage: boolean;
}

interface PersonResult {
  kind: Kind;
  saidWord: boolean;
  fitting: number;
  budgetYen: number;
  steps: Record<Way, Outcome>[];
  calibration: CalibrationSample[];
}

interface Judge {
  ranking: Ranking;
  worth: Worth;
  // Per building, its best unit to this person.
  ofBuilding: Float64Array;
  bestPickable: Place;
  best: Place;
}

function judgeFor(person: Person, city: PhotoCity, ranking: Ranking, unseen: number): Judge {
  const worth = worthOf(person, city, ranking, unseen);
  const ofBuilding = bestPerBuilding(ranking, worth.seen);
  const better = (a: Place, b: Place): Place =>
    ofBuilding[b.building]! > ofBuilding[a.building]! ? b : a;
  const pickable = ranking.order.filter((place) => place.gate === null);
  return {
    ranking,
    worth,
    ofBuilding,
    best: ranking.order.reduce(better),
    bestPickable: pickable.reduce(better),
  };
}

function bestPerBuilding({ scene }: Ranking, values: Float64Array): Float64Array {
  const { start } = scene.units;
  return Float64Array.from({ length: start.length - 1 }, (_, b) =>
    values.subarray(start[b]!, start[b + 1]!).reduce((top, yen) => Math.max(top, yen), -Infinity),
  );
}

// A home is judged by the room it is shown with, against the best room there is.
function outcomeOf(judge: Judge, picks: readonly Place[], order: readonly Place[]): Outcome {
  const { worth, ofBuilding, bestPickable, best } = judge;
  const top = ofBuilding[bestPickable.building]!;
  const behind = picks.map((place) => Math.max(0, top - worth.seen[place.unit]!));
  return {
    topPick: behind[0]!,
    bestOfPicks: Math.min(...behind),
    inPicks: picks.some((place) => place.building === bestPickable.building),
    inFirstPage: order.slice(0, FIRST_PAGE).some((place) => place.building === best.building),
  };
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
  { unseenShare: unseen, reactions: most }: HomeSimConfig,
): PersonResult | null {
  const { seeker } = person;
  const talkWith = (seesTaste: boolean): Talk => {
    const engine = engineFor(city, seeker, seed, seesTaste);
    if (seesTaste && person.word) {
      engine.observe({
        ...person.word,
        type: "style_word",
        space: city.space.spaceId,
        strength: "normal",
        source: "text",
      });
    }
    return { engine, seen: new Set(), favourite: null, random: createRandom(seed) };
  };
  const ours = talkWith(true);
  const plain = talkWith(false);
  const steps: PersonResult["steps"] = [];
  const calibration: CalibrationSample[] = [];
  let fitting = 0;
  for (let reactions = 0; reactions <= most; reactions++) {
    const ranking = rankingIn(ours.engine, inventory);
    if (firstPickable(ranking.order).length < PICKS) return null;
    fitting = ranking.order.length;
    const judge = judgeFor(person, city, ranking, unseen);
    const plainRanking = rankingIn(plain.engine, inventory);
    // Friends are paired by what the engine believes, so its units are its own.
    const plainJudge = judgeFor(person, city, plainRanking, unseen);
    if (ALL_STEPS.includes(reactions)) {
      const picks = shortlistOf(ranking, PICKS);
      const cheapest = cheapestFirst(ranking);
      const byArea = areasFirst(ours.engine, ranking, cheapest);
      steps.push({
        [OURS]: outcomeOf(judge, picks, ranking.order),
        "no taste": outcomeOf(plainJudge, shortlistOf(plainRanking, PICKS), plainRanking.order),
        "best 15 areas, then homes": outcomeOf(judge, firstPickable(byArea), byArea),
        "filters, then cheapest": outcomeOf(judge, firstPickable(cheapest), cheapest),
      });
      calibration.push(calibrationOf(judge, picks[0]!, seeker.budgetYen));
    }
    if (reactions < most) {
      react(ours, judge, seeker.budgetYen);
      react(plain, plainJudge, seeker.budgetYen);
    }
  }
  return {
    kind: seeker.kind,
    saidWord: person.word !== null,
    fitting,
    budgetYen: seeker.budgetYen,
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
    const result = followPerson(person, city, inventory, seed + 10 * p, config);
    if (result) results.push(result);
  }
  return results;
}

const percent = (share: number): string => `${(100 * share).toFixed(0)}%`;
const share = (values: readonly boolean[]): number => mean(values.map(Number));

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
      ).toFixed(0)} (middle person).`,
  );
  const regretAt = (step: number, way: Way, of: readonly PersonResult[]): number =>
    mean(of.map((person) => person.steps[step]![way].bestOfPicks));
  steps.forEach((reactions, s) => {
    console.log(`\nAfter ${String(reactions)} reactions, yen a month behind their own best home`);
    console.log(`${"".padEnd(28)}best of 3 (by city)            top pick   in top 3  in first 20`);
    for (const way of WAYS) {
      const of = people.map((person) => person.steps[s]![way]);
      const byCity = seeds.map((seed) => regretAt(s, way, seed).toFixed(0)).join(" ");
      console.log(
        way.padEnd(28) +
          mean(of.map((o) => o.bestOfPicks))
            .toFixed(0)
            .padStart(6) +
          `  (${byCity})`.padEnd(25) +
          mean(of.map((o) => o.topPick))
            .toFixed(0)
            .padStart(8) +
          percent(share(of.map((o) => o.inPicks))).padStart(11) +
          percent(share(of.map((o) => o.inFirstPage))).padStart(13),
      );
    }
  });
  const last = steps.length - 1;
  console.log("\nWhat Matchi saves each person against the other ways, yen a month (95% interval)");
  const savedLine = (name: string, way: Way, of: readonly PersonResult[]): void => {
    let isShown = false;
    const saved = steps.map((reactions, s) => {
      const gaps = of.map(({ steps: at }) => at[s]![way].bestOfPicks - at[s]![OURS].bestOfPicks);
      const { low, high } = interval95(bootstrapMeans([gaps], config.seed).map(([gap]) => gap!));
      isShown = low > 0;
      return `${String(reactions)}: ${mean(gaps).toFixed(0)} (${low.toFixed(0)} to ${high.toFixed(0)})`;
    });
    console.log(
      `${name.padEnd(28)}${saved.join("   ")}${isShown ? "" : "   NOT SHOWN TO BE BETTER"}`,
    );
  };
  for (const way of WAYS) if (way !== OURS) savedLine(way, way, people);
  const talkers = people.filter((person) => person.saidWord);
  savedLine(`no taste, ${String(talkers.length)} said a word`, "no taste", talkers);
  console.log("\nBy kind of person: best of 3 at first, and after the last reaction");
  for (const kind of KINDS) {
    const of = people.filter((person) => person.kind === kind);
    if (of.length === 0) continue;
    console.log(
      `${kind.padEnd(28)}${String(of.length).padStart(4)}${regretAt(0, OURS, of).toFixed(0).padStart(8)}${regretAt(last, OURS, of).toFixed(0).padStart(8)}`,
    );
  }
  const calibration = calibrate(people.flatMap((person) => person.calibration));
  console.log(
    `\n"Within 3% of the best": said against true, error ${calibration.ece.toFixed(3)} (by city ${seeds
      .map((seed) => calibrate(seed.flatMap((person) => person.calibration)).ece.toFixed(3))
      .join(" ")})`,
  );
  for (const bin of calibration.pBestBins) {
    if (bin.n === 0) continue;
    console.log(
      `  said ${percent(bin.meanPBest).padStart(4)}  true ${percent(bin.hitRate).padStart(4)}  (${String(bin.n)})`,
    );
  }
  const measured: Measured = { regretYen: regretAt(last, OURS, people), ece: calibration.ece };
  const others = Object.fromEntries(
    WAYS.filter((way) => way !== OURS).map((way) => [way, regretAt(last, way, people)]),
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
  const config: HomeSimConfig = baseline?.config ?? {
    people: setting("--people", DEFAULTS.people),
    seeds: setting("--seeds", DEFAULTS.seeds),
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
