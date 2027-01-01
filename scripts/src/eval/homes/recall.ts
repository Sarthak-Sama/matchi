// pnpm eval:homes --recall: does the ranking look closely at the right homes?
// The truth is found the slow way: every person in the belief looks at every room that fits.
import type { Engine, HomeInventory } from "@tokyo/shared";

import { Scorer } from "../../../../shared/dist/engine/homes/candidates.js";
import { createRandom } from "../../homes/sample/random.js";
import { mean } from "../../lib/stats.js";
import { inPart, type Part } from "../simulate/parts.js";
import {
  KINDS,
  beliefIn,
  drawSeeker,
  engineFor,
  inventoryFor,
  makeCity,
  rankingIn,
  type City,
  type Kind,
} from "./users.js";

const MIN_FOUND = 0.99;
const MAX_LOSS_YEN = 100;
const USUAL_FINALISTS = 200;
const FIRST_PAGE = 20;

export interface Recall {
  fitting: number;
  finalists: number;
  // Share of the people in the belief whose own best home is a finalist.
  found: number;
  // What those people lose on average, in yen a month, by taking the best finalist instead.
  lossYen: number;
  // The same share if the finalists were simply the best for the average person.
  foundByAverage: number;
  // The most any choice of 200 homes could reach.
  mostWith200: number;
  // Of the true first three and first twenty homes, how many are in ours.
  top3: number;
  top20: number;
}

const largest = (values: Float64Array, count: number): number[] =>
  Array.from(values, (_, i) => i)
    .filter((i) => values[i]! > -Infinity)
    .sort((a, b) => values[b]! - values[a]!)
    .slice(0, count);

const shareIn = (wanted: readonly number[], shown: ReadonlySet<number>): number =>
  wanted.length === 0 ? 1 : wanted.filter((b) => shown.has(b)).length / wanted.length;

export function recallOf(engine: Engine, inventory: HomeInventory): Recall {
  const { scene, columns, free, order, averageValues } = rankingIn(engine, inventory);
  const { belief } = beliefIn(engine);
  const { start, count, reported } = scene.units;
  const buildings = start.length - 1;
  const buildingOf = new Int32Array(count);
  for (let b = 0; b < buildings; b++) buildingOf.fill(b, start[b]!, start[b + 1]!);
  const average = new Float64Array(buildings).fill(-Infinity);
  averageValues.forEach((yen, u) => {
    average[buildingOf[u]!] = Math.max(average[buildingOf[u]!]!, yen);
  });

  const scorer = new Scorer(scene);
  const favourite = new Float64Array(buildings);
  const expected = new Float64Array(buildings);
  const best = new Float64Array(buildings);
  let lossYen = 0;
  for (let i = 0; i < belief.n; i++) {
    const weight = belief.weights[i]!;
    const values = scorer.forParticle(belief, i);
    best.fill(-Infinity);
    let own = -1;
    for (let u = 0; u < count; u++) {
      if (reported[u] === 1) continue;
      if (own < 0 || values[u]! > values[own]!) own = u;
      if (values[u]! > best[buildingOf[u]!]!) best[buildingOf[u]!] = values[u]!;
    }
    if (own < 0) continue;
    for (let b = 0; b < buildings; b++) expected[b] = expected[b]! + weight * best[b]!;
    favourite[buildingOf[own]!] = favourite[buildingOf[own]!]! + weight;
    let ranked = -Infinity;
    for (let c = 0; c < columns.length; c++) {
      ranked = Math.max(ranked, free.u[i * columns.length + c]!);
    }
    lossYen += weight * Math.max(0, values[own]! - ranked);
  }
  const sharesOf = (homes: Iterable<number>): number =>
    [...homes].reduce((sum, b) => sum + favourite[b]!, 0);
  const shown = (length: number) => new Set(order.slice(0, length).map((place) => place.building));
  return {
    fitting: order.length,
    finalists: columns.length,
    found: sharesOf(columns),
    lossYen,
    foundByAverage: sharesOf(largest(average, USUAL_FINALISTS)),
    mostWith200: sharesOf(largest(favourite, USUAL_FINALISTS)),
    top3: shareIn(largest(expected, 3), shown(3)),
    top20: shareIn(largest(expected, FIRST_PAGE), shown(FIRST_PAGE)),
  };
}

export interface RecallRow extends Recall {
  houses: number;
  city: number;
  kind: Kind;
}

const SIZES = [1_500, 12_000, 20_000] as const;
const CITIES = 3;
const PEOPLE_PER_KIND = 2;
const AREAS = 900;

// Half of them have only said what they need; the others have also reacted to homes twice.
function recallIn(city: City, kind: Kind, seed: number, reactions: number): Recall {
  const seeker = drawSeeker(createRandom(seed), city, kind);
  const engine = engineFor(city, seeker, seed);
  const inventory = inventoryFor(city, seeker);
  const said = { strength: "normal", source: "tap" } as const;
  if (seed % 3 > 0) {
    const { spaceId } = city.space;
    engine.observe({ ...said, type: "style_word", word: "modern", sign: 1, space: spaceId });
  }
  for (let r = 0; r < reactions; r++) {
    const session = engine.homes(inventory);
    const { rows } = session.list({ sort: "best", only: [], from: 3 * r, count: 3 });
    const [a, b, c] = rows.map((row) => session.vector(row.houseId));
    if (a && b && c) engine.observe({ ...said, type: "choose_home", chosen: b, over: [a, c] });
  }
  return recallOf(engine, inventory);
}

// One list of rows for each city.
export function measureRecall(seed: number, part: Part): RecallRow[][] {
  const cities: RecallRow[][] = [];
  let unit = 0;
  for (const houses of SIZES) {
    for (let c = 0; c < CITIES; c++) {
      if (!inPart(part, unit++)) continue;
      const city = makeCity({ houses, areas: AREAS, seed: seed + c });
      const rows: RecallRow[] = [];
      KINDS.forEach((kind, k) => {
        for (let p = 0; p < PEOPLE_PER_KIND; p++) {
          const recall = recallIn(city, kind, seed + 1000 * c + 10 * k + p, 2 * p);
          rows.push({ ...recall, houses, city: c, kind });
        }
      });
      cities.push(rows);
    }
  }
  return cities;
}

const percent = (share: number): string => (100 * share).toFixed(1);

function printRow(name: string, rows: readonly RecallRow[]): void {
  const of = (key: keyof Recall): number[] => rows.map((row) => row[key]);
  console.log(
    [
      name.padEnd(26),
      mean(of("fitting")).toFixed(0).padStart(6),
      mean(of("finalists")).toFixed(0).padStart(6),
      percent(mean(of("found"))).padStart(7),
      percent(Math.min(...of("found"))).padStart(7),
      mean(of("lossYen")).toFixed(1).padStart(7),
      Math.max(...of("lossYen"))
        .toFixed(1)
        .padStart(7),
      percent(mean(of("foundByAverage"))).padStart(9),
      percent(mean(of("mostWith200"))).padStart(9),
      percent(mean(of("top3"))).padStart(6),
      percent(mean(of("top20"))).padStart(6),
    ].join(""),
  );
}

export function reportRecall(rows: readonly RecallRow[]): string[] {
  console.log(
    "Found: share of the people in the belief whose own best home is among the finalists. Loss: yen a month.",
  );
  const failures: string[] = [];
  for (const houses of SIZES) {
    const mine = rows.filter((row) => row.houses === houses);
    console.log(
      `\n${String(houses).padEnd(6)} houses           fit finals  found  worst   loss  worst average best 200  top 3 top 20`,
    );
    for (const kind of KINDS) {
      const ofKind = mine.filter((row) => row.kind === kind);
      printRow(kind, ofKind);
      const found = mean(ofKind.map((row) => row.found));
      const lossYen = mean(ofKind.map((row) => row.lossYen));
      if (found < MIN_FOUND || lossYen > MAX_LOSS_YEN) {
        failures.push(
          `${kind}, ${String(houses)} houses: found ${percent(found)}%, loss ${lossYen.toFixed(0)} yen`,
        );
      }
    }
    printRow("all", mine);
    const byCity = Array.from({ length: CITIES }, (_, c) =>
      percent(mean(mine.filter((row) => row.city === c).map((row) => row.found))),
    );
    console.log(`found, city by city: ${byCity.join(", ")}`);
  }
  return failures;
}
