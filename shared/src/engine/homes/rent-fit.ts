import { HOME_KINDS } from "./inventory.js";
import { sharedBy } from "./party.js";
import { MONEY_BITS, type Screened, type Search } from "./screen.js";
import { hasInsidePhoto } from "./taste.js";

// The gap that photos of the inside leave to be explained.
const PHOTOS_EXPLAIN_PRICE = 0.4;
const MIN_FIT = 50;
// More rows no longer move the fit, and a city-wide search has a hundred thousand.
const FIT_ROWS = 5_000;
const FIT_RIDGE = 1e-6;
const ODD_LIMIT_SD = 2;

export interface RentFit {
  weights: number[];
  means: number[];
  sd: number;
}

// What a home's size, year, walk, commute and the usual rent of its area explain of its monthly price, one fit for each kind,
// on this search's homes before any money limit cuts them off.
export function rentFits(search: Search, screened: Screened): (RentFit | null)[] {
  const { roomHouse, houses, rooms } = search.catalog;
  return HOME_KINDS.map((_, kind) => {
    const usable: number[] = [];
    for (let p = 0; p < screened.rooms.length; p++) {
      const room = screened.rooms[p]!;
      if ((screened.failed[p]! & ~MONEY_BITS) !== 0) continue;
      if (houses.numbers.kind[roomHouse[room]!] !== kind) continue;
      if (rooms.numbers.sizeSqm[room]! > 0) usable.push(p);
    }
    if (usable.length < MIN_FIT) return null;
    const step = Math.ceil(usable.length / FIT_ROWS);
    const sample = usable.filter((_, i) => i % step === 0);
    return fitRent(
      sample.map((p) => rentFacts(search, screened.rooms[p]!)),
      sample.map((p) => Math.log(wholePrice(search, screened, p))),
    );
  });
}

const wholePrice = (search: Search, screened: Screened, p: number): number => {
  const house = search.catalog.roomHouse[screened.rooms[p]!]!;
  const kind = search.catalog.houses.numbers.kind[house]!;
  return screened.monthlyYen[p]! * sharedBy(search.party, kind);
};

function rentFacts(search: Search, room: number): number[] {
  const { houses, rooms, roomHouse } = search.catalog;
  const house = roomHouse[room]!;
  const size = rooms.numbers.sizeSqm[room]!;
  const locality = houses.numbers.locality[house]!;
  return [
    size > 0 ? Math.log(size) : NaN,
    search.thisYear - houses.numbers.yearBuilt[house]!,
    houses.numbers.walk[house]!,
    search.travel.hours[house]!,
    locality < 0 ? NaN : Math.log(search.ctx.rent[locality]!),
  ];
}

export function fitRent(rows: number[][], prices: readonly number[]): RentFit {
  const width = rows[0]!.length;
  const means = Array.from({ length: width }, (_, k) => {
    let sum = 0;
    let known = 0;
    for (const row of rows) {
      if (Number.isNaN(row[k]!)) continue;
      sum += row[k]!;
      known++;
    }
    return known > 0 ? sum / known : 0;
  });
  const priceMean = prices.reduce((sum, price) => sum + price, 0) / prices.length;
  const centred = rows.map((row) => centre(row, means));
  const matrix = Array.from({ length: width }, () => new Array<number>(width + 1).fill(0));
  centred.forEach((row, i) => {
    for (let r = 0; r < width; r++) {
      for (let c = 0; c < width; c++) matrix[r]![c] = matrix[r]![c]! + row[r]! * row[c]!;
      matrix[r]![width] = matrix[r]![width]! + row[r]! * (prices[i]! - priceMean);
    }
  });
  matrix.forEach((row, k) => (row[k] = row[k]! * (1 + FIT_RIDGE) + FIT_RIDGE));
  const slopes = eliminated(matrix);
  const squares = centred.reduce((sum, row, i) => {
    const predicted = row.reduce((total, x, k) => total + x * slopes[k]!, 0);
    return sum + (prices[i]! - priceMean - predicted) ** 2;
  }, 0);
  return { weights: [priceMean, ...slopes], means, sd: Math.sqrt(squares / prices.length) };
}

const centre = (row: readonly number[], means: readonly number[]): number[] =>
  row.map((x, k) => (Number.isNaN(x) ? 0 : x - means[k]!));

function eliminated(matrix: number[][]): number[] {
  const n = matrix.length;
  for (let k = 0; k < n; k++) {
    for (let r = 0; r < n; r++) {
      if (r === k) continue;
      const factor = matrix[r]![k]! / matrix[k]![k]!;
      for (let c = k; c <= n; c++) matrix[r]![c] = matrix[r]![c]! - factor * matrix[k]![c]!;
    }
  }
  return matrix.map((row, k) => row[n]! / row[k]!);
}

// Yen a month above or below what the facts explain, for the whole home. A gap beyond two spreads
// says more about a misread advert than about the home, so it counts no further.
export function oddYen(
  search: Search,
  screened: Screened,
  fits: (RentFit | null)[],
  p: number,
): number {
  const room = screened.rooms[p]!;
  const house = search.catalog.roomHouse[room]!;
  const fit = fits[search.catalog.houses.numbers.kind[house]!];
  if (!fit) return 0;
  const facts = rentFacts(search, room);
  if (Number.isNaN(facts[0]!)) return 0;
  const price = wholePrice(search, screened, p);
  const gap = Math.log(price) - predictedLog(fit, facts);
  const limited = Math.min(ODD_LIMIT_SD * fit.sd, Math.max(-ODD_LIMIT_SD * fit.sd, gap));
  const odd = price * (1 - Math.exp(-limited));
  return hasInsidePhoto(search.catalog, room) ? odd * PHOTOS_EXPLAIN_PRICE : odd;
}

export const predictedLog = (fit: RentFit, facts: readonly number[]): number =>
  centre(facts, fit.means).reduce((sum, x, k) => sum + x * fit.weights[k + 1]!, fit.weights[0]!);

// The usual price of a home like this one, for the whole home, or null before there is a fit.
export function expectedRent(
  search: Search,
  fits: readonly (RentFit | null)[],
  room: number,
): { usualYen: number; spread: number } | null {
  const { catalog } = search;
  const fit = fits[catalog.houses.numbers.kind[catalog.roomHouse[room]!]!];
  const facts = rentFacts(search, room);
  if (!fit || Number.isNaN(facts[0]!)) return null;
  return { usualYen: Math.exp(predictedLog(fit, facts)), spread: fit.sd };
}
