import { weightedMoments } from "../belief-summary.js";
import {
  C_T_INDEX,
  DISCOUNT_INDEX,
  FEATURE_KEYS,
  FEATURE_OFFSET,
  HOME_FEATURE_KEYS,
  HOME_TERMS,
  LAMBDA_B_INDEX,
  SAVING_INDEX,
  type Belief,
  type HomeBreakdown,
  type HomeVector,
} from "../types.js";
import { PARAM, WALK_FEATURE, areaFeature, unitRow, type Scene, type UnitRow } from "./units.js";

const AREA_COUNT = FEATURE_KEYS.length;

export const roomOfUnit = (scene: Scene, unit: number): number =>
  scene.screened.rooms[scene.units.position[unit]!]!;

export const houseOfUnit = (scene: Scene, unit: number): number =>
  scene.search.catalog.roomHouse[roomOfUnit(scene, unit)]!;

// The numbers a home has today. The same numbers rank it and are kept with what is said about it.
export function vectorFrom(scene: Scene, room: number, row: UnitRow, liked: number): HomeVector {
  const { travel, catalog } = scene.search;
  const house = catalog.roomHouse[room]!;
  const areaSat = FEATURE_KEYS.map((_, j) =>
    j === WALK_FEATURE ? scene.walk[house]! : areaFeature(scene, house, j),
  );
  const homeSat = {
    taste: liked,
    condition: row.condition,
    room_size: row.size,
    own_facilities: row.own,
    shared_space: scene.shared[house]!,
    wishes: row.wishes,
  };
  const look = scene.lookOf(room);
  return {
    v: 1,
    house: catalog.houseIds[house]!,
    room: catalog.roomIds[room]!,
    savedYen: row.savedYen,
    overBudgetYen: row.overYen,
    onceYen: row.onceYen,
    oddYen: row.oddYen,
    hours: travel.hours[house]!,
    overCapHours: travel.overCap[house]!,
    sat: [...areaSat, ...HOME_FEATURE_KEYS.map((key) => homeSat[key])],
    ...(look?.z &&
      look.words && {
        look: {
          space: scene.search.space!.spaceId,
          z: Array.from(look.z),
          words: Array.from(look.words),
        },
      }),
  };
}

export const vectorOf = (scene: Scene, unit: number, liked: number): HomeVector =>
  vectorFrom(scene, roomOfUnit(scene, unit), unitRow(scene.units, unit), liked);

export interface AveragePerson {
  theta: Float64Array;
  capCoef: number;
}

export function averagePerson(belief: Belief): AveragePerson {
  const { mean, gammaCt } = weightedMoments(belief);
  return { theta: mean, capCoef: gammaCt };
}

// What each part of a home is worth to the average person, in yen a month.
export function breakdownOf(home: HomeVector, { theta, capCoef }: AveragePerson): HomeBreakdown {
  const homeTerm = (key: (typeof HOME_FEATURE_KEYS)[number], param: number): number =>
    theta[param]! * home.sat[AREA_COUNT + HOME_FEATURE_KEYS.indexOf(key)]!;
  let area = 0;
  for (let j = 0; j < AREA_COUNT; j++) {
    if (j !== WALK_FEATURE) area += theta[FEATURE_OFFSET + j]! * home.sat[j]!;
  }
  const terms = {
    money: theta[SAVING_INDEX]! * home.savedYen - theta[LAMBDA_B_INDEX]! * home.overBudgetYen,
    once: -home.onceYen,
    fair_price: theta[DISCOUNT_INDEX]! * home.oddYen,
    commute: -theta[C_T_INDEX]! * home.hours - capCoef * home.overCapHours,
    walk: theta[FEATURE_OFFSET + WALK_FEATURE]! * home.sat[WALK_FEATURE]!,
    area,
    taste: homeTerm("taste", PARAM.taste),
    condition: homeTerm("condition", PARAM.condition),
    room_size: homeTerm("room_size", PARAM.size),
    own_facilities: homeTerm("own_facilities", PARAM.own),
    shared_space: homeTerm("shared_space", PARAM.shared),
    wishes: homeTerm("wishes", PARAM.wishes),
  };
  return { ...terms, total: HOME_TERMS.reduce((sum, term) => sum + terms[term], 0) };
}

export function subtractHome(a: HomeBreakdown, b: HomeBreakdown): HomeBreakdown {
  const out = { ...a, total: a.total - b.total };
  for (const term of HOME_TERMS) out[term] = a[term] - b[term];
  return out;
}
