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
const SAMPLED_PEOPLE = 64;
const LIST_LENGTH = 60;
const RANKED_HOUSES = 200;
const RANK_ALL_BELOW = 300;
const ROOMS_PER_HOUSE = 2;
const SAMPLE_SALT = 0x1f83d9ab;
const NO_LOOK = -1;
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
  private readonly areaSat: Float64Array;
  private readonly houseArea: Int32Array;
  private readonly houseValue: Float64Array;
  private readonly looks: Look[] = [];
  private readonly unitLook: Int32Array;
  private readonly liked: Float64Array;

  constructor(private readonly scene: Scene) {
    const { units, search } = scene;
    this.values = new Float64Array(units.count);
    this.unitHouse = new Int32Array(units.count);
    this.unitLook = new Int32Array(units.count).fill(NO_LOOK);
    const houseSlot = new Int32Array(search.catalog.houses.count).fill(-1);
    const lookSlot = new Map<Look, number>();
    for (let u = 0; u < units.count; u++) {
      const house = houseOfUnit(scene, u);
      if (houseSlot[house]! < 0) houseSlot[house] = this.houses.push(house) - 1;
      this.unitHouse[u] = houseSlot[house]!;
      const look = units.look[u];
      if (!look || !scene.taste) continue;
      let slot = lookSlot.get(look);
      if (slot === undefined) {
        slot = this.looks.push(look) - 1;
        lookSlot.set(look, slot);
      }
      this.unitLook[u] = slot;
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
    const { units, search, walk, shared } = this.scene;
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
      this.houseValue[s] =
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
    for (let u = 0; u < units.count; u++) {
      const look = this.unitLook[u]!;
      this.values[u] =
        this.houseValue[this.unitHouse[u]!]! +
        saving * units.savedYen[u]! -
        lambda * units.overYen[u]! -
        units.onceYen[u]! +
        odd * units.oddYen[u]! +
        tasteWeight * (look < 0 ? 0.5 : this.liked[look]!) +
        condition * units.condition[u]! +
        size * units.size[u]! +
        own * units.own[u]! +
        wishes * units.wishes[u]! -
        units.missYen[u]! -
        units.waitYen[u]! -
        (units.reported[u] === 1 ? REPORTED_LAST_YEN : 0);
    }
    return this.values;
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

function samplePeople(belief: Belief, seed: number): number[] {
  const rng = createRng((seed ^ SAMPLE_SALT) >>> 0);
  const first = rng.next();
  const people: number[] = [];
  let reached = belief.weights[0]!;
  let i = 0;
  for (let s = 0; s < SAMPLED_PEOPLE; s++) {
    const point = (s + first) / SAMPLED_PEOPLE;
    while (reached < point && i < belief.n - 1) reached += belief.weights[++i]!;
    people.push(i);
  }
  return people;
}

export interface Candidate {
  building: number;
  units: number[];
}

// The homes worth ranking with every particle: the average person's favourites, then by turns the
// favourites of 64 people drawn from the belief.
export function pickCandidates(scene: Scene, scorer: Scorer, average: Float64Array): Candidate[] {
  const { units, search } = scene;
  const { belief, seed } = search;
  if (units.count < RANK_ALL_BELOW) return everyUnit(scene);
  const chosen = new Map<number, number[]>();
  const add = (list: Favourites, place: number, limit: number): void => {
    if (place >= list.count) return;
    const building = list.building[place]!;
    const unit = list.unit[place]!;
    const kept = chosen.get(building);
    if (!kept) {
      if (chosen.size < limit) chosen.set(building, [unit]);
    } else if (kept.length < ROOMS_PER_HOUSE && !kept.includes(unit)) {
      kept.push(unit);
    }
  };
  const mean = favourites(scene, average, MEAN_FIRST);
  for (let place = 0; place < mean.count; place++) add(mean, place, RANKED_HOUSES);
  const people = [...new Set(samplePeople(belief, seed))];
  const lists = people.map((i) => favourites(scene, scorer.forParticle(belief, i), LIST_LENGTH));
  for (let place = 0; place < LIST_LENGTH && chosen.size < RANKED_HOUSES; place++) {
    for (const list of lists) add(list, place, RANKED_HOUSES);
  }
  return [...chosen].map(([building, kept]) => ({ building, units: kept }));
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
