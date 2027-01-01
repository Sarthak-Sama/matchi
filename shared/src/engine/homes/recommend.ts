import type { Evidence, HomeGate, HomeVector, UtilityMatrix } from "../types.js";
import { expectedUtility, utilityMatrix } from "../utility.js";
import { Scorer, bestUnits, pickCandidates, type Candidate } from "./candidates.js";
import { drawUnit, roomFor, travelNoise } from "./draws.js";
import { gateOf } from "./gate.js";
import type { Screened, Search } from "./screen.js";
import { buildScene, type Scene } from "./units.js";
import { readTaste } from "./taste.js";
import {
  averagePerson,
  breakdownOf,
  houseOfUnit,
  roomOfUnit,
  subtractHome,
  type AveragePerson,
} from "./utility.js";

export const PICKS = 3;
const NEAR_SHARE = 0.03;
// Homes further apart than this in what they cost or offer ask for a different trade.
const TRADE_SHARE = 0.1;
const PICKS_PER_OPERATOR = 2;

// One building at one place in the order, with the unit it is shown with.
export interface Place {
  building: number;
  unit: number;
  rank: number;
  gate: HomeGate | null;
}

export interface Ranking {
  scene: Scene;
  person: AveragePerson;
  // Columns are buildings: columns[c] in both matrices. Free is for learning, noisy for confidence.
  columns: readonly number[];
  free: UtilityMatrix;
  noisy: Float32Array;
  bestNoisy: Float64Array;
  // Every home that fits, best first.
  order: readonly Place[];
  placeOf: ReadonlyMap<number, Place>;
  columnOf: ReadonlyMap<number, number>;
  vectors: Map<number, HomeVector>;
  averageValues: Float64Array;
  // What a home is worth on average, in yen a month.
  worthOf(place: Place): number;
}

interface Columns {
  free: Float32Array;
  noisy: Float32Array;
  best: Int32Array;
  // Of the unit it is shown with.
  chanceYen: Float64Array;
  vectors: Map<number, HomeVector>;
}

// In each particle a building is worth its best unit; it is shown with the one that is best on
// average.
function drawColumns(scene: Scene, candidates: readonly Candidate[]): Columns {
  const { n, weights } = scene.search.belief;
  const width = candidates.length;
  const free = new Float32Array(n * width).fill(-Infinity);
  const noisy = new Float32Array(n * width).fill(-Infinity);
  const best = new Int32Array(width);
  const chanceYen = new Float64Array(width);
  const vectors = new Map<number, HomeVector>();
  // One building's column, written out once it is whole: a step down the matrix is a step far away.
  const freeColumn = new Float32Array(n);
  const noisyColumn = new Float32Array(n);
  const room = roomFor(n);
  candidates.forEach(({ units }, c) => {
    let bestMean = -Infinity;
    let house = -1;
    let travel: Float64Array | null = null;
    freeColumn.fill(-Infinity);
    noisyColumn.fill(-Infinity);
    for (const unit of units) {
      if (houseOfUnit(scene, unit) !== house) {
        house = houseOfUnit(scene, unit);
        travel = travelNoise(scene, house);
      }
      const drawn = drawUnit(scene, unit, travel, room);
      let mean = -drawn.chanceYen;
      for (let i = 0; i < n; i++) {
        const value = drawn.free[i]!;
        mean += weights[i]! * value;
        if (value > freeColumn[i]!) freeColumn[i] = value;
        if (drawn.noisy[i]! > noisyColumn[i]!) noisyColumn[i] = drawn.noisy[i]!;
      }
      vectors.set(unit, drawn.vector);
      if (mean > bestMean) {
        bestMean = mean;
        best[c] = unit;
        chanceYen[c] = drawn.chanceYen;
      }
    }
    for (let i = 0, at = c; i < n; i++, at += width) {
      free[at] = freeColumn[i]!;
      noisy[at] = noisyColumn[i]!;
    }
  });
  return { free, noisy, best, chanceYen, vectors };
}

export function rankHomes(search: Search, screened: Screened): Ranking {
  const { belief, buildings } = search;
  const taste = readTaste(search.space, search.log, search.seed, belief.n);
  const scene = buildScene(search, screened, taste);
  const person = averagePerson(belief);
  const scorer = new Scorer(scene);
  const averageValues = Float64Array.from(scorer.forAverage(person));
  const candidates = pickCandidates(scene, scorer, averageValues);
  const columns = candidates.map(({ building }) => building);
  const drawn = drawColumns(scene, candidates);
  const free = utilityMatrix(drawn.free, belief.n, columns.length);
  const expected = expectedUtility(free, belief.weights).map((yen, c) => yen - drawn.chanceYen[c]!);

  const ranked = columns.map((building, c) => ({ building, unit: drawn.best[c]! }));
  const byValue = ranked
    .map((_, c) => c)
    .sort((a, b) => expected[b]! - expected[a]! || columns[a]! - columns[b]!);
  const columnOf = new Map(columns.map((building, c) => [building, c]));
  const averageBest = bestUnits(scene, averageValues);
  const rest: { building: number; unit: number }[] = [];
  for (let building = 0; building < buildings.count; building++) {
    const unit = averageBest[building]!;
    if (unit >= 0 && !columnOf.has(building)) rest.push({ building, unit });
  }
  rest.sort((a, b) => averageValues[b.unit]! - averageValues[a.unit]! || a.building - b.building);
  const order = [...byValue.map((c) => ranked[c]!), ...rest].map((place, at) => ({
    ...place,
    rank: at + 1,
    gate: gateOfUnit(scene, place.unit),
  }));
  return {
    scene,
    person,
    columns,
    free,
    noisy: drawn.noisy,
    bestNoisy: rowMaxima(drawn.noisy, belief.n, columns.length),
    order,
    placeOf: new Map(order.map((place) => [place.building, place])),
    columnOf,
    vectors: drawn.vectors,
    averageValues,
    worthOf: ({ building, unit }) => {
      const column = columnOf.get(building);
      return column === undefined ? averageValues[unit]! : expected[column]!;
    },
  };
}

function rowMaxima(values: Float32Array, rows: number, width: number): Float64Array {
  const maxima = new Float64Array(rows).fill(-Infinity);
  for (let i = 0; i < rows; i++) {
    for (let c = 0; c < width; c++) maxima[i] = Math.max(maxima[i]!, values[i * width + c]!);
  }
  return maxima;
}

// A group is only as sure as its least certain room.
function gateOfUnit(scene: Scene, unit: number): HomeGate | null {
  const { search, screened, units } = scene;
  const positions = units.group[unit] ?? [units.position[unit]!];
  for (const p of positions) {
    const gate = gateOf(search.catalog, screened.rooms[p]!, search.now);
    if (gate !== null) return gate;
  }
  return null;
}

const TRADED = ["money", "commute", "walk", "condition", "room_size"] as const;
const SAYS_TRADE: ReadonlySet<Evidence["type"]> = new Set([
  "choose_home",
  "reject_home",
  "compare_importance",
  "time_tradeoff",
]);

// Two homes that give up the same things for the same things, as the average person values them.
function isSameTrade(ranking: Ranking, a: Place, b: Place): boolean {
  const { person, scene } = ranking;
  const gap = subtractHome(
    breakdownOf(vectorOfPlace(ranking, a), person),
    breakdownOf(vectorOfPlace(ranking, b), person),
  );
  return TRADED.every((term) => Math.abs(gap[term]) < TRADE_SHARE * scene.search.belief.scale);
}

// The first homes of the one order that can be picks today, at most two from one operator. Until
// the person says what they would trade, a home that repeats a pick gives way to one worth almost
// as much that trades differently.
export function shortlistOf(ranking: Ranking, k: number): Place[] {
  const { scene, order } = ranking;
  const { log, belief, catalog } = scene.search;
  const operatorOf = ({ unit }: Place): string =>
    catalog.houses.info[houseOfUnit(scene, unit)]!.operator;
  const picks: Place[] = [];
  const canFollow = (place: Place): boolean => {
    if (place.gate !== null || picks.includes(place)) return false;
    const operator = operatorOf(place);
    if (operator === "") return true;
    return picks.filter((pick) => operatorOf(pick) === operator).length < PICKS_PER_OPERATOR;
  };
  const isNew = (place: Place): boolean => !picks.some((pick) => isSameTrade(ranking, pick, place));
  const isTradeKnown = log.some((item) => SAYS_TRADE.has(item.type));
  while (picks.length < k) {
    const next = order.find(canFollow);
    if (!next) break;
    const least = ranking.worthOf(next) - NEAR_SHARE * belief.scale;
    const other =
      isTradeKnown || isNew(next)
        ? undefined
        : order.find(
            (place) => canFollow(place) && ranking.worthOf(place) >= least && isNew(place),
          );
    picks.push(other ?? next);
  }
  return picks;
}

// A building's noisy value to every particle, drawn on the spot when it was not ranked.
export function noisyOf(ranking: Ranking, place: Place): Float64Array {
  const { scene, columnOf, columns, noisy } = ranking;
  const column = columnOf.get(place.building);
  if (column === undefined) {
    const drawn = drawUnit(scene, place.unit);
    ranking.vectors.set(place.unit, drawn.vector);
    return drawn.noisy;
  }
  const { n } = scene.search.belief;
  return Float64Array.from({ length: n }, (_, i) => noisy[i * columns.length + column]!);
}

export function vectorOfPlace(ranking: Ranking, place: Place): HomeVector {
  const { vectors, scene } = ranking;
  let vector = vectors.get(place.unit);
  if (!vector) {
    vector = drawUnit(scene, place.unit).vector;
    vectors.set(place.unit, vector);
  }
  return vector;
}

export interface Standing {
  pNear: number;
  nearYen: number;
  regretYen: number;
}

// How close a home comes to the best one we know of, over everything we are unsure about.
export function standingOf(ranking: Ranking, place: Place): Standing {
  const { belief } = ranking.scene.search;
  const nearYen = NEAR_SHARE * belief.scale;
  const noisy = noisyOf(ranking, place);
  let pNear = 0;
  let regretYen = 0;
  for (let i = 0; i < belief.n; i++) {
    const behind = Math.max(0, ranking.bestNoisy[i]! - noisy[i]!);
    regretYen += belief.weights[i]! * behind;
    if (behind <= nearYen) pNear += belief.weights[i]!;
  }
  return { pNear: Math.min(1, pNear), nearYen, regretYen };
}

// The homes a question could still move: those that can be picks, or all when none can.
export function pickableColumns(ranking: Ranking): number[] {
  const { columns, placeOf } = ranking;
  const all = columns.map((_, c) => c);
  const pickable = all.filter((c) => placeOf.get(columns[c]!)!.gate === null);
  return pickable.length > 0 ? pickable : all;
}

// What not knowing the person better costs: the picks against the best pickable home, on what the
// adverts say. Unknown fees and availability are left out, because no answer would settle them.
export function learnableRisk(ranking: Ranking, picks: readonly Place[]): number {
  const { free, columnOf, scene } = ranking;
  const { belief } = scene.search;
  const shown = picks.flatMap(({ building }) => columnOf.get(building) ?? []);
  if (shown.length === 0) return 0;
  const columns = pickableColumns(ranking);
  let risk = 0;
  for (let i = 0; i < belief.n; i++) {
    const row = i * free.nAreas;
    let best = -Infinity;
    let bestShown = -Infinity;
    for (const c of columns) best = Math.max(best, free.u[row + c]!);
    for (const c of shown) bestShown = Math.max(bestShown, free.u[row + c]!);
    risk += belief.weights[i]! * Math.max(0, best - bestShown);
  }
  return risk;
}

// Under this share of the budget one more question saves less than 300 yen a month: measured by
// pnpm eval:homes:stop, which switches it off.
export const HOMES_STOP = { riskShare: 0.015 };

export const isRiskLow = (ranking: Ranking, riskYen: number): boolean =>
  riskYen < HOMES_STOP.riskShare * ranking.scene.search.belief.scale;

export const houseIdOf = (ranking: Ranking, place: Place): string => {
  const { scene } = ranking;
  return scene.search.catalog.houseIds[houseOfUnit(scene, place.unit)]!;
};

export const roomOfPlace = (ranking: Ranking, place: Place): number =>
  roomOfUnit(ranking.scene, place.unit);
