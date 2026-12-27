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
import { normalCdf } from "./noise.js";
import { averageLikedShare, type Look } from "./taste.js";
import { PARAM, WALK_FEATURE, areaFeature, type Scene } from "./units.js";
import { houseOfUnit, type AveragePerson } from "./utility.js";

const AREA_COUNT = FEATURE_KEYS.length;
const MEAN_FIRST = 50;
const MEAN_KEPT = 30;
const SAMPLED_PEOPLE = 128;
const FINAL_PEOPLE = 4000;
// A second choice counts a little: it is the likeliest best home of the people not sampled.
const RUNNER_UP = 0.1;
const LIST_LENGTH = 40;
const RANKED_HOUSES = 200;
// A broad search over a whole city has more first choices than that.
const MOST_HOUSES = 320;
const RANK_ALL_BELOW = 300;
const ROOMS_PER_HOUSE = 2;
const MOST_ROOMS = 4;
const SAMPLE_SALT = 0x1f83d9ab;
const NO_LOOK = -1;
const NO_OPINION = 0.5;
// Numbers kept side by side for each unit, so that scoring reads memory in order.
const PACKED = 8;
const REPORTED_LAST_YEN = 1e12;

// The unit one person would take in each of their best buildings, best first.
interface Favourites {
  count: number;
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
  // Per look: its style numbers and stated words in one row, and what its spread divides by.
  private readonly lookRows: Float64Array;
  private readonly lookScale: Float64Array;
  private readonly areaValue: Float64Array;
  private readonly unitLook: Int32Array;
  private readonly liked: Float64Array;
  // Whose liking `liked` holds, or -1.
  private readonly likedOf: Int32Array;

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
    this.likedOf = new Int32Array(this.looks.length).fill(-1);
    this.lookScale = Float64Array.from(this.looks, ({ spread }) => Math.sqrt(1 + spread * spread));
    this.lookRows = this.packLooks();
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
    this.areaValue = new Float64Array(areaOf.length);
  }

  private packLooks(): Float64Array {
    const { taste } = this.scene;
    if (!taste) return new Float64Array(0);
    const { width, columns, space } = taste;
    const rows = new Float64Array(this.looks.length * width);
    this.looks.forEach(({ z, words }, l) => {
      if (z) rows.set(z, l * width);
      columns.forEach(({ column }, c) => {
        rows[l * width + space.dims + c] = words?.[column] ?? 0;
      });
    });
    return rows;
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
    this.likedOf.fill(-1);
    this.score(theta, 0, capCoef);
    return this.addTaste(theta[PARAM.taste]!);
  }

  forParticle(belief: Belief, i: number): Float64Array {
    for (let l = 0; l < this.liked.length; l++) this.liked[l] = this.likes(i, l);
    this.likedOf.fill(i);
    this.beforeTaste(belief, i);
    return this.addTaste(belief.theta[i * PARAM_COUNT + PARAM.taste]!);
  }

  // What each unit is worth to one person apart from its looks.
  beforeTaste({ theta }: Belief, i: number): Float64Array {
    const row = i * PARAM_COUNT;
    return this.score(theta, row, theta[row + GAMMA_INDEX]! * theta[row + C_T_INDEX]!);
  }

  // How much person i likes the look of the k-th unit, from 0 to 1. Many units share a look, so it
  // is worked out once for each person.
  likedBy(i: number, k: number): number {
    const look = this.unitLook[k]!;
    if (look < 0) return NO_OPINION;
    if (this.likedOf[look] !== i) {
      this.likedOf[look] = i;
      this.liked[look] = this.likes(i, look);
    }
    return this.liked[look]!;
  }

  // The same as likedShare(standing(taste, look, i), look.spread).
  private likes(i: number, look: number): number {
    const { draws, width } = this.scene.taste!;
    const row = i * width;
    const at = look * width;
    let sum = 0;
    for (let k = 0; k < width; k++) sum += draws[row + k]! * this.lookRows[at + k]!;
    return normalCdf(sum / this.lookScale[look]!);
  }

  private addTaste(weight: number): Float64Array {
    const { values, unitLook, liked } = this;
    for (let k = 0; k < values.length; k++) {
      const look = unitLook[k]!;
      values[k] = values[k]! + weight * (look < 0 ? NO_OPINION : liked[look]!);
    }
    return values;
  }

  private score(theta: Float64Array, row: number, capCoef: number): Float64Array {
    const { search, walk, shared } = this.scene;
    const { packed, values, unitHouse, houseValue, areaValue } = this;
    const { hours, overCap } = search.travel;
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
    const condition = theta[row + PARAM.condition]!;
    const size = theta[row + PARAM.size]!;
    const own = theta[row + PARAM.own]!;
    const wishes = theta[row + PARAM.wishes]!;
    for (let k = 0, at = 0; k < values.length; k++, at += PACKED) {
      values[k] =
        houseValue[unitHouse[k]!]! +
        packed[at]! +
        saving * packed[at + 1]! -
        lambda * packed[at + 2]! +
        odd * packed[at + 3]! +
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
      out.unit[at] = out.unit[at - 1]!;
      at--;
    }
    out.value[at] = value;
    out.unit[at] = unit;
    out.count = Math.min(length, out.count + 1);
  }
  return out;
}

interface Sampled {
  person: number;
  // How many times the draw landed on them.
  count: number;
}

// Evenly spaced through the belief's weight, so nobody likely is missed.
function samplePeople(belief: Belief, seed: number, draws: number): Sampled[] {
  const rng = createRng((seed ^ SAMPLE_SALT) >>> 0);
  const start = rng.next();
  const people: Sampled[] = [];
  let reached = belief.weights[0]!;
  let i = 0;
  for (let s = 0; s < draws; s++) {
    const point = (s + start) / draws;
    while (reached < point && i < belief.n - 1) reached += belief.weights[++i]!;
    const last = people.at(-1);
    if (last?.person === i) last.count++;
    else people.push({ person: i, count: 1 });
  }
  return people;
}

export interface Candidate {
  building: number;
  units: number[];
}

// The homes worth ranking with every particle. A few people look at everything and each names
// their favourites; then everyone votes among those, and each home that is someone's first choice
// is kept, as far as there is room.
export function pickCandidates(scene: Scene, scorer: Scorer, average: Float64Array): Candidate[] {
  const { units, search } = scene;
  const { belief, seed } = search;
  if (units.count < RANK_ALL_BELOW) return everyUnit(scene);
  const liked = favourites(scene, average, MEAN_FIRST);
  const sure = liked.unit.subarray(0, Math.min(MEAN_KEPT, liked.count));
  const named = new Set(liked.unit.subarray(0, liked.count));
  for (const { person } of samplePeople(belief, seed, SAMPLED_PEOPLE)) {
    const list = favourites(scene, scorer.forParticle(belief, person), LIST_LENGTH);
    for (let place = 0; place < list.count; place++) named.add(list.unit[place]!);
  }
  const pool = Int32Array.from(named);
  return elected(scene, pool, countVotes(scene, pool), sure);
}

interface Votes {
  // Per unit: how many people would take it.
  first: Float64Array;
  // The same, and a little for each person's best home in another building.
  total: Float64Array;
}

function countVotes(scene: Scene, pool: Int32Array<ArrayBuffer>): Votes {
  const { belief, seed } = scene.search;
  const scorer = new Scorer(scene, pool);
  const owner = pool.map((unit) => buildingOfUnit(scene, unit));
  const first = new Float64Array(pool.length);
  const total = new Float64Array(pool.length);
  for (const { person, count } of samplePeople(belief, seed, FINAL_PEOPLE)) {
    const plain = scorer.beforeTaste(belief, person);
    const weight = belief.theta[person * PARAM_COUNT + PARAM.taste]!;
    let best = -1;
    let next = -1;
    let bestYen = -Infinity;
    let nextYen = -Infinity;
    for (let k = 0; k < plain.length; k++) {
      // Even a look they love would not bring it among their first two.
      if (plain[k]! + weight <= nextYen) continue;
      const yen = plain[k]! + weight * scorer.likedBy(person, k);
      if (yen > bestYen) {
        if (best >= 0 && owner[best] !== owner[k]) {
          next = best;
          nextYen = bestYen;
        }
        best = k;
        bestYen = yen;
      } else if (yen > nextYen && owner[k] !== owner[best]) {
        next = k;
        nextYen = yen;
      }
    }
    first[best] = first[best]! + count;
    total[best] = total[best]! + count;
    if (next >= 0) total[next] = total[next]! + count * RUNNER_UP;
  }
  return { first, total };
}

// Fills the usual number of places, and goes beyond it only for rooms that are a first choice.
function elected(scene: Scene, pool: Int32Array, votes: Votes, sure: Int32Array): Candidate[] {
  const byVotes = Array.from(pool, (_, k) => k).sort(
    (a, b) => votes.total[b]! - votes.total[a]! || a - b,
  );
  const kept = new Map<number, number[]>();
  for (const unit of sure) kept.set(buildingOfUnit(scene, unit), [unit]);
  for (const k of byVotes) {
    const unit = pool[k]!;
    const building = buildingOfUnit(scene, unit);
    const isChosen = votes.first[k]! > 0;
    const rooms = kept.get(building);
    if (!rooms) {
      if (kept.size < (isChosen ? MOST_HOUSES : RANKED_HOUSES)) kept.set(building, [unit]);
    } else if (rooms.length < (isChosen ? MOST_ROOMS : ROOMS_PER_HOUSE) && !rooms.includes(unit)) {
      rooms.push(unit);
    }
  }
  return [...kept].map(([building, units]) => ({ building, units }));
}

const buildingOfUnit = (scene: Scene, unit: number): number =>
  scene.search.buildings.ofHouse[houseOfUnit(scene, unit)]!;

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
