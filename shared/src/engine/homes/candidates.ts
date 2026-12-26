import { createRng } from "../rng.js";
import {
  C_T_INDEX,
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  GAMMA_INDEX,
  LAMBDA_B_INDEX,
  PARAM_COUNT,
  SAVING_INDEX,
  type Belief,
} from "../types.js";
import { averageLikedShare, likedShare, standing, type Look } from "./taste.js";
import { PARAM, WALK_FEATURE, areaFeature, type Scene } from "./units.js";
import { houseOfUnit, type AveragePerson } from "./utility.js";

const AREA_COUNT = FEATURE_KEYS.length;
const MEAN_FIRST = 50;
const MEAN_KEPT = 30;
const SAMPLED_PEOPLE = 64;
const FINAL_PEOPLE = 1500;
// A second choice counts a little: it is the likeliest best home of the people not sampled.
const RUNNER_UP = 0.1;
const LIST_LENGTH = 60;
const RANKED_HOUSES = 200;
const RANK_ALL_BELOW = 300;
const ROOMS_PER_HOUSE = 2;
const SAMPLE_SALT = 0x1f83d9ab;
const NO_LOOK = -1;
// Numbers kept side by side for each unit, so that scoring reads memory in order.
const PACKED = 8;
const REPORTED_LAST_YEN = 1e12;

// The best buildings for one person, best first, with the unit they would take in each.
interface Favourites {
  count: number;
  building: Int32Array;
  unit: Int32Array;
  value: Float64Array;
}

// Scores every unit for one person at a time. Areas and houses are worked out once per person, so
// a room costs a handful of multiplications.
export class Scorer {
  readonly values: Float64Array;
  private readonly houses: number[] = [];
  private readonly unitHouse: Int32Array;
  private readonly packed: Float64Array;
  private readonly areaSat: Float64Array;
  private readonly houseArea: Int32Array;
  private readonly houseValue: Float64Array;
  private readonly looks: Look[] = [];
  private readonly unitLook: Int32Array;
  private readonly liked: Float64Array;

  // Every unit, or only the ones given; values run beside them.
  constructor(
    private readonly scene: Scene,
    chosen = Int32Array.from({ length: scene.units.count }, (_, u) => u),
  ) {
    const { units, search } = scene;
    const { length } = chosen;
    this.values = new Float64Array(length);
    this.unitHouse = new Int32Array(length);
    this.packed = new Float64Array(length * PACKED);
    this.unitLook = new Int32Array(length).fill(NO_LOOK);
    const houseSlot = new Int32Array(search.catalog.houses.count).fill(-1);
    const lookSlot = new Map<Look, number>();
    for (let k = 0; k < length; k++) {
      const u = chosen[k]!;
      const house = houseOfUnit(scene, u);
      if (houseSlot[house]! < 0) houseSlot[house] = this.houses.push(house) - 1;
      this.unitHouse[k] = houseSlot[house]!;
      this.pack(k, u);
      const look = units.look[u];
      if (!look || !scene.taste) continue;
      let slot = lookSlot.get(look);
      if (slot === undefined) {
        slot = this.looks.push(look) - 1;
        lookSlot.set(look, slot);
      }
      this.unitLook[k] = slot;
    }
    this.liked = new Float64Array(this.looks.length);
    this.houseValue = new Float64Array(this.houses.length);
    const areaSlot = new Map<number, number>();
    const areaOf: number[] = [];
    this.houseArea = Int32Array.from(this.houses, (house) => {
      const locality = search.catalog.houses.numbers.locality[house]!;
      let slot = areaSlot.get(locality);
      if (slot === undefined) {
        slot = areaOf.push(house) - 1;
        areaSlot.set(locality, slot);
      }
      return slot;
    });
    this.areaSat = Float64Array.from(
      areaOf.flatMap((house) =>
        FEATURE_KEYS.map((_, j) => (j === WALK_FEATURE ? 0 : areaFeature(scene, house, j))),
      ),
    );
  }

  private pack(k: number, u: number): void {
    const { units } = this.scene;
    const at = k * PACKED;
    const reported = units.reported[u] === 1 ? REPORTED_LAST_YEN : 0;
    this.packed[at] = -(units.onceYen[u]! + units.missYen[u]! + units.waitYen[u]! + reported);
    this.packed[at + 1] = units.savedYen[u]!;
    this.packed[at + 2] = units.overYen[u]!;
    this.packed[at + 3] = units.oddYen[u]!;
    this.packed[at + 4] = units.condition[u]!;
    this.packed[at + 5] = units.size[u]!;
    this.packed[at + 6] = units.own[u]!;
    this.packed[at + 7] = units.wishes[u]!;
  }

  forAverage({ theta, capCoef }: AveragePerson): Float64Array {
    const { taste } = this.scene;
    if (taste) this.looks.forEach((look, l) => (this.liked[l] = averageLikedShare(taste, look)));
    return this.score(theta, 0, capCoef);
  }

  forParticle(belief: Belief, i: number): Float64Array {
    const { taste } = this.scene;
    if (taste) {
      this.looks.forEach((look, l) => {
        this.liked[l] = likedShare(standing(taste, look, i), look.spread);
      });
    }
    const row = i * PARAM_COUNT;
    const { theta } = belief;
    return this.score(theta, row, theta[row + GAMMA_INDEX]! * theta[row + C_T_INDEX]!);
  }

  private score(theta: Float64Array, row: number, capCoef: number): Float64Array {
    const { search, walk, shared } = this.scene;
    const { packed, values, unitHouse, unitLook, houseValue, liked } = this;
    const { hours, overCap } = search.travel;
    const areaValue = new Float64Array(this.areaSat.length / AREA_COUNT);
    for (let a = 0; a < areaValue.length; a++) {
      let value = 0;
      for (let j = 0; j < AREA_COUNT; j++) {
        value += theta[row + FEATURE_OFFSET + j]! * this.areaSat[a * AREA_COUNT + j]!;
      }
      areaValue[a] = value;
    }
    const time = theta[row + C_T_INDEX]!;
    const walkWeight = theta[row + FEATURE_OFFSET + WALK_FEATURE]!;
    const sharedWeight = theta[row + PARAM.shared]!;
    for (let s = 0; s < this.houses.length; s++) {
      const h = this.houses[s]!;
      houseValue[s] =
        areaValue[this.houseArea[s]!]! -
        time * hours[h]! -
        capCoef * overCap[h]! +
        walkWeight * walk[h]! +
        sharedWeight * shared[h]!;
    }
    const saving = theta[row + SAVING_INDEX]!;
    const lambda = theta[row + LAMBDA_B_INDEX]!;
    const odd = theta[row + DISCOUNT_INDEX]!;
    const tasteWeight = theta[row + PARAM.taste]!;
    const condition = theta[row + PARAM.condition]!;
    const size = theta[row + PARAM.size]!;
    const own = theta[row + PARAM.own]!;
    const wishes = theta[row + PARAM.wishes]!;
    for (let k = 0, at = 0; k < values.length; k++, at += PACKED) {
      const look = unitLook[k]!;
      values[k] =
        houseValue[unitHouse[k]!]! +
        packed[at]! +
        saving * packed[at + 1]! -
        lambda * packed[at + 2]! +
        odd * packed[at + 3]! +
        tasteWeight * (look < 0 ? 0.5 : liked[look]!) +
        condition * packed[at + 4]! +
        size * packed[at + 5]! +
        own * packed[at + 6]! +
        wishes * packed[at + 7]!;
    }
    return values;
  }
}

export function bestUnits(scene: Scene, values: Float64Array): Int32Array {
  const { start } = scene.units;
  const best = new Int32Array(start.length - 1).fill(-1);
  for (let b = 0; b < best.length; b++) {
    for (let u = start[b]!; u < start[b + 1]!; u++) {
      if (best[b]! < 0 || values[u]! > values[best[b]!]!) best[b] = u;
    }
  }
  return best;
}

// Keeps a short sorted list instead of sorting every building.
function favourites(scene: Scene, values: Float64Array, length: number): Favourites {
  const { start } = scene.units;
  const out: Favourites = {
    count: 0,
    building: new Int32Array(length),
    unit: new Int32Array(length),
    value: new Float64Array(length),
  };
  for (let b = 0; b < start.length - 1; b++) {
    let unit = -1;
    let value = -Infinity;
    for (let u = start[b]!; u < start[b + 1]!; u++) {
      if (values[u]! > value) {
        value = values[u]!;
        unit = u;
      }
    }
    if (unit < 0 || value <= -REPORTED_LAST_YEN / 2) continue;
    if (out.count === length && value <= out.value[length - 1]!) continue;
    let at = Math.min(out.count, length - 1);
    while (at > 0 && out.value[at - 1]! < value) {
      out.value[at] = out.value[at - 1]!;
      out.building[at] = out.building[at - 1]!;
      out.unit[at] = out.unit[at - 1]!;
      at--;
    }
    out.value[at] = value;
    out.building[at] = b;
    out.unit[at] = unit;
    out.count = Math.min(length, out.count + 1);
  }
  return out;
}

// Evenly spaced through the belief's weight, so nobody likely is missed.
function samplePeople(belief: Belief, seed: number, count: number): number[] {
  const rng = createRng((seed ^ SAMPLE_SALT) >>> 0);
  const first = rng.next();
  const people: number[] = [];
  let reached = belief.weights[0]!;
  let i = 0;
  for (let s = 0; s < count; s++) {
    const point = (s + first) / count;
    while (reached < point && i < belief.n - 1) reached += belief.weights[++i]!;
    people.push(i);
  }
  return people;
}

export interface Candidate {
  building: number;
  units: number[];
}

// The homes worth ranking with every particle. A few people look at everything and each names
// their favourites; then many people choose among those, and the homes chosen most are kept.
export function pickCandidates(scene: Scene, scorer: Scorer, average: Float64Array): Candidate[] {
  const { units, search } = scene;
  const { belief, seed } = search;
  if (units.count < RANK_ALL_BELOW) return everyUnit(scene);
  const pool = new Map<number, number[]>();
  const add = (list: Favourites): void => {
    for (let place = 0; place < list.count; place++) {
      const unit = list.unit[place]!;
      const kept = pool.get(list.building[place]!);
      if (!kept) pool.set(list.building[place]!, [unit]);
      else if (kept.length < ROOMS_PER_HOUSE && !kept.includes(unit)) kept.push(unit);
    }
  };
  add(favourites(scene, average, MEAN_FIRST));
  const byAverage = [...pool.keys()];
  for (const i of new Set(samplePeople(belief, seed, SAMPLED_PEOPLE))) {
    add(favourites(scene, scorer.forParticle(belief, i), LIST_LENGTH));
  }
  const candidates = [...pool].map(([building, kept]) => ({ building, units: kept }));
  if (candidates.length <= RANKED_HOUSES) return candidates;
  const votes = countVotes(scene, candidates);
  const order = candidates.map((_, c) => c);
  const kept = new Set(byAverage.slice(0, MEAN_KEPT));
  order.sort((a, b) => votes[b]! - votes[a]! || a - b);
  for (const c of order) if (kept.size < RANKED_HOUSES) kept.add(candidates[c]!.building);
  return candidates.filter(({ building }) => kept.has(building));
}

// How many people would take each home, and a little for each one's second choice.
function countVotes(scene: Scene, candidates: readonly Candidate[]): Float64Array {
  const { belief, seed } = scene.search;
  const scorer = new Scorer(scene, Int32Array.from(candidates.flatMap(({ units }) => units)));
  const owner = Int32Array.from(candidates.flatMap(({ units }, c) => units.map(() => c)));
  const votes = new Float64Array(candidates.length);
  for (const i of samplePeople(belief, seed, FINAL_PEOPLE)) {
    const values = scorer.forParticle(belief, i);
    let first = -1;
    let second = -1;
    for (let k = 0; k < values.length; k++) {
      if (first < 0 || values[k]! > values[first]!) {
        if (first < 0 || owner[first] !== owner[k]) second = first;
        first = k;
      } else if (owner[k] !== owner[first] && (second < 0 || values[k]! > values[second]!)) {
        second = k;
      }
    }
    votes[owner[first]!] = votes[owner[first]!]! + 1;
    if (second >= 0) votes[owner[second]!] = votes[owner[second]!]! + RUNNER_UP;
  }
  return votes;
}

function everyUnit(scene: Scene): Candidate[] {
  const { start, reported } = scene.units;
  const candidates: Candidate[] = [];
  for (let b = 0; b < start.length - 1; b++) {
    const units: number[] = [];
    for (let u = start[b]!; u < start[b + 1]!; u++) if (reported[u] === 0) units.push(u);
    if (units.length > 0) candidates.push({ building: b, units });
  }
  return candidates;
}
