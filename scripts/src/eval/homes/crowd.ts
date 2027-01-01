// pnpm eval:homes --crowd: 2,000 invented renters, drawn from the engine's own starting
// assumptions, each take their best home. Do they spend and choose as surveyed renters do?
import { Scorer } from "../../../../shared/dist/engine/homes/candidates.js";
import { createRandom } from "../../homes/sample/random.js";
import { mean, quantile } from "../../lib/stats.js";
import { inPart, type Part } from "../simulate/parts.js";
import {
  KINDS,
  beliefIn,
  drawSeeker,
  engineFor,
  inventoryFor,
  makeCity,
  rankingIn,
  type City,
  type Kind,
} from "./users.js";

const CITIES = 3;
const HOUSES = 4_000;
const AREAS = 300;
// Budgets from the cheapest tenth of the market to the dearest, the same for every kind.
const BUDGET_RANKS = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.95] as const;
const RENTERS = 2_000;
const TARGET = { low: 0.85, high: 0.97 } as const;
const NEWER_YEARS = 10;
const MIN_HOMES = 10;
const THIS_YEAR = 2026;

export interface CrowdRow {
  kind: Kind;
  budgetRank: number;
  // Each share is of the budget.
  paid: number[];
  randomPaid: number;
  // What nine in ten of the homes that fit cost less than: nearly the most they could spend.
  dearest: number;
  newer: number;
  randomNewer: number;
}

function groupOf(city: City, kind: Kind, rank: number, seed: number, renters: number) {
  const random = createRandom(seed);
  const seeker = drawSeeker(random, city, kind, [rank, rank]);
  const engine = engineFor(city, seeker, seed);
  const { scene, order } = rankingIn(engine, inventoryFor(city, seeker));
  if (order.length < MIN_HOMES) return null;
  const { units, search } = scene;
  const { belief } = beliefIn(engine);
  const paidFor = (u: number): number => 1 - units.savedYen[u]! / seeker.budgetYen;
  const isNewer = (u: number): boolean => {
    const house = search.catalog.roomHouse[scene.screened.rooms[units.position[u]!]!]!;
    return city.stored.houses[house]!.yearBuilt! >= THIS_YEAR - NEWER_YEARS;
  };
  const scorer = new Scorer(scene);
  const taken = Array.from({ length: renters }, () => {
    const values = scorer.forParticle(belief, random.int(belief.n));
    let best = 0;
    for (let u = 1; u < values.length; u++) if (values[u]! > values[best]!) best = u;
    return best;
  });
  // A random pick takes a building first, then a room in it, so big houses do not count more.
  const any = order.map(({ building }) => {
    const from = units.start[building]!;
    return from + random.int(units.start[building + 1]! - from);
  });
  const all = Array.from({ length: units.count }, (_, u) => paidFor(u));
  return {
    kind,
    budgetRank: rank,
    paid: taken.map(paidFor),
    randomPaid: mean(any.map(paidFor)),
    dearest: quantile(all, 0.9),
    newer: mean(taken.map((u) => Number(isNewer(u)))),
    randomNewer: mean(any.map((u) => Number(isNewer(u)))),
  } satisfies CrowdRow;
}

export function measureCrowd(seed: number, part: Part): CrowdRow[][] {
  const groups = CITIES * KINDS.length * BUDGET_RANKS.length;
  const renters = Math.ceil(RENTERS / groups);
  return Array.from({ length: CITIES }, (_, c) => c)
    .filter((c) => inPart(part, c))
    .map((c) => {
      const city = makeCity({ houses: HOUSES, areas: AREAS, seed: seed + c });
      return KINDS.flatMap((kind, k) =>
        BUDGET_RANKS.flatMap(
          (rank, b) => groupOf(city, kind, rank, seed + 1000 * c + 20 * k + b, renters) ?? [],
        ),
      );
    });
}

const percent = (share: number): string => `${(100 * share).toFixed(0)}%`.padStart(7);

function printRow(name: string, rows: readonly CrowdRow[]): void {
  const of = (value: (row: CrowdRow) => number): string => percent(mean(rows.map(value)));
  console.log(
    name.padEnd(28) +
      of((row) => mean(row.paid)) +
      of((row) => row.randomPaid) +
      of((row) => row.dearest) +
      of((row) => row.newer).padStart(12) +
      of((row) => row.randomNewer),
  );
}

export function reportCrowd(cities: readonly CrowdRow[][]): string[] {
  const rows = cities.flat();
  console.log(`${String(rows.reduce((sum, row) => sum + row.paid.length, 0))} renters`);
  console.log(`${"share of the budget".padEnd(28)}   paid random 9 in 10   up to 10 y random\n`);
  for (const kind of KINDS) {
    printRow(
      kind,
      rows.filter((row) => row.kind === kind),
    );
  }
  console.log("\nby how dear the budget is for the market");
  for (const rank of BUDGET_RANKS) {
    printRow(
      `dearer than ${percent(rank).trim()}`,
      rows.filter((row) => row.budgetRank === rank),
    );
  }
  console.log("");
  printRow("everyone", rows);
  const paid = mean(rows.map((row) => mean(row.paid)));
  const byCity = cities.map((city) => percent(mean(city.map((row) => mean(row.paid)))).trim());
  console.log(`paid, city by city: ${byCity.join(", ")}`);
  const failures: string[] = [];
  if (paid < TARGET.low || paid > TARGET.high) {
    failures.push(`they pay ${percent(paid).trim()} of the budget, not 85-97%`);
  }
  if (mean(rows.map((row) => row.newer)) <= mean(rows.map((row) => row.randomNewer))) {
    failures.push("they choose newer buildings no more often than a random pick");
  }
  return failures;
}
