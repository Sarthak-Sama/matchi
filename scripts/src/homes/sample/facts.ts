import type { FactKey, FactValues, HomeKind } from "@tokyo/shared";

import type { Random } from "./random.js";

export interface Building {
  homeType: HomeKind;
  yearBuilt: number;
  floors: number;
  family: boolean;
}

// How often it is so, and how often an advert says so when it is, or says not when it isn't.
type Rate = readonly [truth: number | ((b: Building) => number), sayYes: number, sayNo: number];

const newer = (b: Building): boolean => b.yearBuilt >= 2005;
const share = (b: Building): boolean => b.homeType === "share_house";

// Facts of the whole building, and house rules.
const BUILDING_RATES: Partial<Record<FactKey, Rate>> = {
  lift: [(b) => (b.floors >= 6 ? 0.97 : b.floors >= 4 ? 0.45 : 0.02), 0.85, 0.1],
  auto_lock: [(b) => (newer(b) ? 0.7 : 0.2), 0.9, 0.05],
  video_intercom: [(b) => (newer(b) ? 0.75 : 0.3), 0.7, 0],
  cameras: [(b) => (newer(b) ? 0.55 : 0.2), 0.6, 0],
  delivery_box: [(b) => (newer(b) ? 0.65 : 0.1), 0.8, 0],
  bicycle_parking: [0.65, 0.75, 0.2],
  motorbike_parking: [0.18, 0.7, 0.15],
  car_parking: [(b) => (b.homeType === "house" ? 0.7 : b.family ? 0.35 : 0.08), 0.85, 0.3],
  barrier_free: [(b) => (newer(b) ? 0.12 : 0.02), 0.6, 0],
  quake_resistant: [(b) => (b.yearBuilt >= 1981 ? 1 : 0.1), 0.45, 0],
  city_gas: [0.85, 0.6, 0],
  pets_ok: [(b) => (share(b) ? 0.05 : b.family ? 0.3 : 0.18), 0.95, 0.45],
  instruments_ok: [(b) => (b.homeType === "house" ? 0.25 : 0.07), 0.9, 0.5],
  piano_ok: [(b) => (b.homeType === "house" ? 0.15 : 0.05), 0.85, 0.25],
  office_ok: [0.08, 0.85, 0.4],
  friends_may_share: [(b) => (share(b) ? 0.7 : b.family ? 0.3 : 0.05), 0.7, 0.25],
  two_people_ok: [(b) => (share(b) ? 0.15 : b.family ? 0.95 : 0.35), 0.8, 0.45],
  couples_ok: [(b) => (share(b) ? 0.2 : b.family ? 0.95 : 0.5), 0.4, 0.15],
  children_ok: [(b) => (share(b) ? 0.02 : b.family ? 0.85 : 0.3), 0.4, 0.15],
  foreigners_ok: [(b) => (share(b) ? 0.95 : 0.55), 0.5, 0.2],
  students_ok: [(b) => (share(b) ? 0.9 : 0.75), 0.4, 0.1],
  older_people_ok: [(b) => (share(b) ? 0.15 : 0.5), 0.35, 0.15],
  women_only: [(b) => (share(b) ? 0.12 : 0.004), 1, 0.15],
  japanese_needed: [(b) => (share(b) ? 0.1 : 0.25), 0.3, 0],
  no_guarantor_person: [0.6, 0.6, 0],
  online_viewing: [0.5, 0.6, 0],
  card_payment: [0.4, 0.5, 0],
  free_internet: [(b) => (share(b) ? 0.97 : newer(b) ? 0.45 : 0.15), 0.85, 0],
  renovated: [(b) => (newer(b) ? 0.02 : 0.3), 0.85, 0],
  designer: [(b) => (newer(b) ? 0.15 : 0.02), 0.85, 0],
};

// Facts of one room or flat.
const ROOM_RATES: Partial<Record<FactKey, Rate>> = {
  separate_bath_toilet: [(b) => (share(b) ? 0.9 : newer(b) ? 0.85 : 0.55), 0.9, 0.6],
  washstand: [(b) => (newer(b) ? 0.65 : 0.3), 0.85, 0],
  reheating_bath: [(b) => (b.family ? 0.65 : 0.2), 0.8, 0],
  bathroom_dryer: [(b) => (newer(b) ? 0.7 : 0.1), 0.85, 0],
  system_kitchen: [(b) => (newer(b) ? 0.75 : 0.3), 0.8, 0],
  two_burners: [(b) => (b.family ? 0.85 : 0.45), 0.75, 0],
  gas_stove: [(b) => (share(b) ? 0.6 : 0.55), 0.65, 0],
  induction: [0.2, 0.8, 0],
  aircon: [0.99, 0.95, 0],
  wood_floor: [0.92, 0.85, 0],
  floor_heating: [(b) => (newer(b) && b.family ? 0.2 : 0.01), 0.85, 0],
  balcony: [(b) => (share(b) ? 0.2 : 0.85), 0.85, 0.2],
  south_facing: [0.3, 0.75, 0],
  corner: [0.25, 0.75, 0],
  loft: [0.07, 0.95, 0],
  closet: [0.85, 0.7, 0],
  walk_in_closet: [(b) => (newer(b) && b.family ? 0.35 : 0.03), 0.85, 0],
  indoor_washer: [(b) => (share(b) ? 0.5 : newer(b) ? 0.98 : 0.8), 0.85, 0.4],
  appliances: [(b) => (share(b) ? 0.9 : 0.05), 0.8, 0],
  monthly_ok: [(b) => (share(b) ? 0.35 : 0.08), 0.8, 0.05],
  free_rent: [0.07, 0.95, 0],
};

function statedFacts(
  random: Random,
  building: Building,
  rates: Partial<Record<FactKey, Rate>>,
): FactValues {
  const facts: FactValues = {};
  for (const [fact, [truth, sayYes, sayNo]] of Object.entries(rates)) {
    const p = typeof truth === "number" ? truth : truth(building);
    const is = random.chance(p);
    if (random.chance(is ? sayYes : sayNo)) facts[fact as FactKey] = is;
  }
  return facts;
}

export function buildingFacts(random: Random, building: Building): FactValues {
  const facts = statedFacts(random, building, BUILDING_RATES);
  if (share(building) && random.chance(0.35)) facts.min_age = 18;
  if (share(building) && random.chance(0.25)) facts.max_age = random.pick([30, 35, 40, 45]);
  return facts;
}

export const roomFacts = (random: Random, building: Building): FactValues =>
  statedFacts(random, building, ROOM_RATES);
