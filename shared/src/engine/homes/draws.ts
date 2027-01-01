import { capHours, monthlyHours } from "../area-terms.js";
import { homeValues } from "../home-kernels.js";
import { C_T_INDEX, GAMMA_INDEX, PARAM_COUNT, type HomeVector } from "../types.js";
import { TRAVEL_ANCHOR_CORRELATION } from "../utility.js";
import {
  SALT,
  drawAt,
  logSpread,
  normalCdf,
  normalStream,
  uniformStream,
  type Stream,
} from "./noise.js";
import { minutesSd } from "./screen.js";
import { likedShare, standing } from "./taste.js";
import { MISS_SHARE, PARAM, conditionOf, goneOdds, unsaidMusts, type Scene } from "./units.js";
import { houseOfUnit, roomOfUnit, vectorOf } from "./utility.js";

const NO_COMMUTE_SD_SHARE = 0.35;
const EVEN = 0.5;

// A unit's worth to every particle. `free` knows only what the listing says; `noisy` also draws
// what nobody knows yet.
export interface UnitDraws {
  free: Float64Array;
  noisy: Float64Array;
  // How much of its average is luck. What someone likes and how much looks matter to them are drawn
  // apart, so any link between the two is chance, and no home should gain a place by it.
  chanceYen: number;
  // With the look at the average of how much the particles like it.
  vector: HomeVector;
}

// Room for the draws of one unit. Whoever draws hundreds hands the same room in each time.
export interface Room {
  known: Float64Array;
  free: Float64Array;
  noisy: Float64Array;
}

export const roomFor = (n: number): Room => ({
  known: new Float64Array(n),
  free: new Float64Array(n),
  noisy: new Float64Array(n),
});

interface Chance {
  odds: number;
  stream: Stream;
}

// What no advert settles: is it still there, has everyone a door, is each unsaid must met?
function missChances(scene: Scene, unit: number): Chance[] {
  const { search, screened, units } = scene;
  const { catalog, seed } = search;
  const positions = units.group[unit] ?? [units.position[unit]!];
  const rooms = positions.map((p) => screened.rooms[p]!);
  const id = catalog.roomIds[rooms[0]!]!;
  const gone = Math.max(...rooms.map((room) => goneOdds(search, room)));
  const chances: Chance[] = [{ odds: gone, stream: uniformStream(seed, SALT.gone, id) }];
  const noDoor = 1 - screened.doors[positions[0]!]!;
  const unsaid = [noDoor, ...unsaidMusts(search, rooms[0]!)];
  unsaid.forEach((odds, k) => {
    if (odds > 0) chances.push({ odds, stream: uniformStream(seed, SALT.miss + k * 16, id) });
  });
  return chances;
}

// What each draw of a home's unknowns adds to its worth, in yen a month. Null adds nothing.
type Noise = Float64Array | null;

export function travelNoise(scene: Scene, house: number): Noise {
  const { search } = scene;
  const { profile, party, travel, catalog, seed, belief } = search;
  if (profile.anchors.length === 0) return null;
  const caps = capHours(profile);
  const correlation = search.ctx.travelAnchorCorrelation ?? TRAVEL_ANCHOR_CORRELATION;
  const together = Math.sqrt(correlation);
  const alone = Math.sqrt(1 - correlation);
  const legs = profile.anchors.map((anchor, m) => {
    const minutes = travel.used[m]![house]!;
    const isKnown = (search.minutes[anchor.id]?.[house] ?? NaN) >= 0;
    const calibrated = minutesSd(search, house, minutes);
    const perMinute = monthlyHours(1, anchor.tripsPerWeek);
    return {
      minutes,
      sd: isKnown ? calibrated : Math.max(calibrated, NO_COMMUTE_SD_SHARE * minutes),
      perMinute,
      cap: caps[m] ?? Infinity,
      ofAnchor: normalStream(seed, SALT.anchor, anchor.id),
      ofHouse: normalStream(seed, SALT.commute, `${catalog.houseIds[house]}|${anchor.id}`),
    };
  });
  // Hours a month per person, and the hours beyond the cap.
  const { n, theta } = belief;
  const hours = new Float64Array(n);
  const overCap = new Float64Array(n);
  const { commuters } = party;
  for (const { minutes, sd, perMinute, cap, ofAnchor, ofHouse } of legs) {
    const usual = minutes * perMinute;
    const usuallyOver = Math.max(0, usual - cap);
    for (let i = 0; i < n; i++) {
      const z = together * drawAt(ofAnchor, i) + alone * drawAt(ofHouse, i);
      const drawn = Math.max(1, minutes + sd * z) * perMinute;
      hours[i] = hours[i]! + (drawn - usual) / commuters;
      overCap[i] = overCap[i]! + (Math.max(0, drawn - cap) - usuallyOver) / commuters;
    }
  }
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    hours[i] = -theta[row + C_T_INDEX]! * (hours[i]! + theta[row + GAMMA_INDEX]! * overCap[i]!);
  }
  return hours;
}

export function conditionNoise(scene: Scene, room: number, condition?: number): Noise {
  const { search } = scene;
  const { belief, seed, catalog } = search;
  const usual = condition ?? conditionOf(search, room, false);
  const sd = conditionOf(search, room, true);
  if (!(sd > 0)) return null;
  const stream = normalStream(seed, SALT.condition, catalog.roomIds[room]!);
  const { n, theta } = belief;
  const noise = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const drawn = Math.min(1, Math.max(0, usual + sd * drawAt(stream, i)));
    noise[i] = theta[i * PARAM_COUNT + PARAM.condition]! * (drawn - usual);
  }
  return noise;
}

function unknownFees(scene: Scene, unit: number): { mean: number; spread: number } {
  const { units, screened, search } = scene;
  const positions = units.group[unit] ?? [units.position[unit]!];
  const { unit: stated } = search.party;
  // One operator's rooms share the fee it left out, so their spreads add up instead of averaging out.
  const each = positions.reduce((sum, p) => sum + screened.unknownSdYen[p]!, 0) / positions.length;
  const mean =
    positions.reduce((sum, p) => sum + screened.unknownMeanYen[p]!, 0) / positions.length;
  return { mean: mean * stated, spread: logSpread(mean, each * each) };
}

// Every stream is keyed by the room, the house or the anchor, never by its place in a list, so
// adding or removing other homes leaves these draws alone.
// The rooms of one house share its journeys, so whoever draws several passes them along.
export function drawUnit(
  scene: Scene,
  unit: number,
  travel = travelNoise(scene, houseOfUnit(scene, unit)),
  { known, free, noisy } = roomFor(scene.search.belief.n),
): UnitDraws {
  const { search, units, taste } = scene;
  const { belief, seed, catalog } = search;
  const { n, theta, weights } = belief;
  const room = roomOfUnit(scene, unit);
  const id = catalog.roomIds[room]!;
  const look = taste ? units.look[unit]! : null;
  const plain = vectorOf(scene, unit, 0);
  const fees = unknownFees(scene, unit);
  const feeStream = normalStream(seed, SALT.fees, id);
  const chances = missChances(scene, unit);
  const missYen = MISS_SHARE * belief.scale;
  const waitYen = units.waitYen[unit]!;
  const expectedYen = units.missYen[unit]! + waitYen;
  const condition = conditionNoise(scene, room, units.condition[unit]!);
  const tasteStream = normalStream(seed, SALT.taste, id);

  let likedOnAverage = taste ? 0 : EVEN;
  let weightYen = 0;
  let looksYen = 0;
  homeValues(theta, n, plain, known);
  for (let i = 0; i < n; i++) {
    const tasteWeight = theta[i * PARAM_COUNT + PARAM.taste]!;
    let liked = EVEN;
    let likedDraw = EVEN;
    if (taste && look) {
      const at = standing(taste, look, i);
      liked = likedShare(at, look.spread);
      likedDraw = normalCdf(at + look.spread * drawAt(tasteStream, i));
      likedOnAverage += liked / n;
      weightYen += weights[i]! * tasteWeight;
      looksYen += weights[i]! * tasteWeight * liked;
    }
    free[i] = known[i]! + tasteWeight * liked - expectedYen;
    noisy[i] = known[i]! + tasteWeight * likedDraw - waitYen;
  }
  if (fees.mean > 0) {
    const { mean, spread } = fees;
    const half = (spread * spread) / 2;
    for (let i = 0; i < n; i++) {
      noisy[i] = noisy[i]! - mean * (Math.exp(spread * drawAt(feeStream, i) - half) - 1);
    }
  }
  for (const { odds, stream } of chances) {
    for (let i = 0; i < n; i++) if (drawAt(stream, i) < odds) noisy[i] = noisy[i]! - missYen;
  }
  for (const noise of [condition, travel]) {
    if (noise) for (let i = 0; i < n; i++) noisy[i] = noisy[i]! + noise[i]!;
  }
  const chanceYen = looksYen - weightYen * likedOnAverage;
  return { free, noisy, chanceYen, vector: vectorOf(scene, unit, likedOnAverage) };
}
