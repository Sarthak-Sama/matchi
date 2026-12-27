import { median } from "../../domain/stats.js";
import { homeValues } from "../home-kernels.js";
import { LAMBDA_B_INDEX, PARAM_COUNT, SAVING_INDEX, type HomeWaiting } from "../types.js";
import { conditionNoise, travelNoise } from "./draws.js";
import { drawAt, normalStream, SALT } from "./noise.js";
import { PRIVATE_ROOM, SHARE_HOUSE, WHOLE_UNIT } from "./inventory.js";
import { noisyOf, type Place, type Ranking } from "./recommend.js";
import { expectedRent } from "./rent-fit.js";
import { newPricer, payerYen, priceRoom, takesParty, type Pricer } from "./screen.js";
import { averageLikedShare } from "./taste.js";
import { passingRooms, rowFor, type Scene } from "./units.js";
import { breakdownOf, vectorFrom } from "./utility.js";

const MIN_SPREAD = 0.08;
const RANGE_Z = 1.2816;
const TRIED = 20;
const SHOWN = 5;
const BEATS = 0.5;

interface FullHouse {
  building: number;
  room: number;
  reason: HomeWaiting["reason"];
  // Per payer, a month and all in.
  usualYen: number;
  spread: number;
  onceYen: number;
}

// What a room here usually costs: its own rooms' last prices, else what homes like it cost.
function usualPrice(scene: Scene, rooms: readonly number[], pricer: Pricer) {
  const { search } = scene;
  const monthly: number[] = [];
  const once: number[] = [];
  const priced: number[] = [];
  for (const room of rooms) {
    if (!(search.catalog.rooms.numbers.rentYen[room]! > 0)) continue;
    priceRoom(search, room, pricer);
    priced.push(room);
    monthly.push(pricer.price.monthlyYen);
    once.push(pricer.price.sunkYen / search.months + pricer.extra.monthlyMeanYen);
  }
  if (monthly.length > 0) {
    const usualYen = median(monthly);
    const logs = monthly.map((yen) => Math.log(yen / usualYen));
    const spread = Math.sqrt(logs.reduce((sum, gap) => sum + gap * gap, 0) / logs.length);
    const gaps = monthly.map((yen) => Math.abs(yen - usualYen));
    // The room that costs about the usual price stands for the one that may open.
    const room = priced[gaps.indexOf(Math.min(...gaps))]!;
    return { room, usualYen, spread: Math.max(MIN_SPREAD, spread), onceYen: median(once) };
  }
  const expected = expectedRent(search, scene.fits, rooms[0]!);
  return expected && { ...expected, room: rooms[0]!, onceYen: 0 };
}

function fullHouses(scene: Scene): FullHouse[] {
  const { search, screened, units } = scene;
  const { buildings, catalog, party } = search;
  const { type } = catalog.rooms.numbers;
  const pricer = newPricer(search);
  const takes = takesParty(search);
  const budget = search.profile.budget;
  const limit = budget?.firm ? payerYen(search, budget.value) : Infinity;
  const found: FullHouse[] = [];
  for (let building = 0; building < buildings.count; building++) {
    if (units.start[building + 1]! > units.start[building]!) continue;
    const from = buildings.start[building]!;
    const first = buildings.rooms[from];
    if (from === buildings.start[building + 1] || first === undefined) continue;
    if (catalog.houses.numbers.kind[catalog.roomHouse[first]!] !== SHARE_HOUSE) continue;
    const free = screened.start[building + 1]! - screened.start[building]!;
    const someFit = party.ownDoors && free > 0 && passingRooms(scene, building).length > 0;
    if (free > 0 && !someFit) continue;
    const rooms = buildings.rooms
      .slice(from, buildings.start[building + 1])
      .filter((room) => type[room] === PRIVATE_ROOM || type[room] === WHOLE_UNIT)
      .filter((room) => takes(room));
    if (rooms.length < party.people && party.ownDoors) continue;
    if (rooms.length === 0) continue;
    const usual = usualPrice(scene, Array.from(rooms), pricer);
    if (!usual || usual.usualYen > limit) continue;
    const reason = someFit ? "more_rooms_needed" : "full";
    found.push({ building, reason, ...usual });
  }
  return found;
}

// Full houses that would beat today's best pick in more than half the draws if a room opened at
// its usual price. How soon one opens is not known until we have watched a house for a while.
export function worthWaitingFor(ranking: Ranking, top: Place | undefined): HomeWaiting[] {
  const { scene, person } = ranking;
  const { search, taste } = scene;
  const { belief, catalog, party, seed } = search;
  const houses = fullHouses(scene).map((house) => {
    const look = scene.lookOf(house.room);
    const liked = taste && look ? averageLikedShare(taste, look) : 0.5;
    const row = rowFor(scene, house.room, house.usualYen, house.onceYen, 0, 0, 0);
    const vector = vectorFrom(scene, house.room, row, liked);
    return { ...house, vector, value: breakdownOf(vector, person).total };
  });
  houses.sort((a, b) => b.value - a.value || a.building - b.building);
  const best = top ? noisyOf(ranking, top) : null;
  const waiting: HomeWaiting[] = [];
  for (const { room, reason, usualYen, spread, vector } of houses.slice(0, TRIED)) {
    const houseId = catalog.houseIds[catalog.roomHouse[room]!]!;
    const prices = normalStream(seed, SALT.price, houseId);
    const travel = travelNoise(scene, catalog.roomHouse[room]!);
    const condition = conditionNoise(scene, room);
    const known = homeValues(belief.theta, belief.n, vector);
    let pBeatsTop = 0;
    for (let i = 0; best && i < belief.n; i++) {
      const row = i * PARAM_COUNT;
      const yen = usualYen * Math.exp(spread * drawAt(prices, i)) * party.unit;
      const saved = Math.max(0, scene.budgetYen - yen) - vector.savedYen;
      const over = Math.max(0, yen - scene.budgetYen) - vector.overBudgetYen;
      const value =
        known[i]! +
        belief.theta[row + SAVING_INDEX]! * saved -
        belief.theta[row + LAMBDA_B_INDEX]! * over +
        (travel?.[i] ?? 0) +
        (condition?.[i] ?? 0);
      if (value > best[i]!) pBeatsTop += belief.weights[i]!;
    }
    if (best && pBeatsTop <= BEATS) continue;
    waiting.push({
      houseId,
      reason,
      usualYen: Math.round(usualYen),
      rangeYen: [
        Math.round(usualYen * Math.exp(-RANGE_Z * spread)),
        Math.round(usualYen * Math.exp(RANGE_Z * spread)),
      ],
      pBeatsTop: best && Math.min(1, pBeatsTop),
      pOpens30Days: null,
    });
  }
  return waiting.sort((a, b) => (b.pBeatsTop ?? 0) - (a.pBeatsTop ?? 0)).slice(0, SHOWN);
}
