import { capHours, monthlyHours } from "../area-terms.js";
import { homeValue } from "../home-kernels.js";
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
  // With the look at the average of how much the particles like it.
  vector: HomeVector;
}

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

// What one draw of a home's unknowns adds to its worth, in yen a month.
type Noise = (i: number) => number;

const NONE: Noise = () => 0;

export function travelNoise(scene: Scene, house: number): Noise {
  const { search } = scene;
  const { profile, party, travel, catalog, seed, belief } = search;
  if (profile.anchors.length === 0) return NONE;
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
  return (i) => {
    // Hours a month per person, and the hours beyond the cap.
    let hours = 0;
    let overCap = 0;
    for (const leg of legs) {
      const z = together * drawAt(leg.ofAnchor, i) + alone * drawAt(leg.ofHouse, i);
      const drawn = Math.max(1, leg.minutes + leg.sd * z) * leg.perMinute;
      const usual = leg.minutes * leg.perMinute;
      hours += (drawn - usual) / party.commuters;
      overCap += (Math.max(0, drawn - leg.cap) - Math.max(0, usual - leg.cap)) / party.commuters;
    }
    const row = i * PARAM_COUNT;
    return -belief.theta[row + C_T_INDEX]! * (hours + belief.theta[row + GAMMA_INDEX]! * overCap);
  };
}

export function conditionNoise(scene: Scene, room: number, condition?: number): Noise {
  const { search } = scene;
  const { belief, seed, catalog } = search;
  const usual = condition ?? conditionOf(search, room, false);
  const sd = conditionOf(search, room, true);
  if (!(sd > 0)) return NONE;
  const stream = normalStream(seed, SALT.condition, catalog.roomIds[room]!);
  return (i) => {
    const drawn = Math.min(1, Math.max(0, usual + sd * drawAt(stream, i)));
    return belief.theta[i * PARAM_COUNT + PARAM.condition]! * (drawn - usual);
  };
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
export function drawUnit(scene: Scene, unit: number): UnitDraws {
  const { search, units, taste } = scene;
  const { belief, seed, catalog } = search;
  const { n, theta, weights } = belief;
  const room = roomOfUnit(scene, unit);
  const id = catalog.roomIds[room]!;
  const look = taste ? units.look[unit]! : null;
  const plain = vectorOf(scene, unit, 0);
  const free = new Float64Array(n);
  const noisy = new Float64Array(n);

  const fees = unknownFees(scene, unit);
  const feeStream = normalStream(seed, SALT.fees, id);
  const chances = missChances(scene, unit);
  const missYen = MISS_SHARE * belief.scale;
  const expectedYen = units.missYen[unit]! + units.waitYen[unit]!;
  const travel = travelNoise(scene, houseOfUnit(scene, unit));
  const condition = conditionNoise(scene, room, units.condition[unit]!);
  const tasteStream = normalStream(seed, SALT.taste, id);

  let likedOnAverage = taste ? 0 : EVEN;
  let weightYen = 0;
  let looksYen = 0;
  for (let i = 0; i < n; i++) {
    const row = i * PARAM_COUNT;
    const tasteWeight = theta[row + PARAM.taste]!;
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
    const known = homeValue(theta, row, plain);
    free[i] = known + tasteWeight * liked - expectedYen;

    let value = known + tasteWeight * likedDraw - units.waitYen[unit]!;
    if (fees.mean > 0) {
      const { mean, spread } = fees;
      value -= mean * (Math.exp(spread * drawAt(feeStream, i) - (spread * spread) / 2) - 1);
    }
    for (const { odds, stream } of chances) if (drawAt(stream, i) < odds) value -= missYen;
    noisy[i] = value + condition(i) + travel(i);
  }
  // What someone likes and how much looks matter to them are drawn apart, so on average one tells
  // nothing about the other. Taking out the chance link keeps a home's place from hanging on it.
  const chanceYen = weightYen * likedOnAverage - looksYen;
  for (let i = 0; i < n; i++) {
    free[i] = free[i]! + chanceYen;
    noisy[i] = noisy[i]! + chanceYen;
  }
  return { free, noisy, vector: vectorOf(scene, unit, likedOnAverage) };
}
