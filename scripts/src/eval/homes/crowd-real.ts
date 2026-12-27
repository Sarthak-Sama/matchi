// pnpm eval:homes --crowd --real [--fresh <seed,seed>]: the same check on the homes really stored,
// with the twelve test requests and fresh ones. The hunts that found these homes searched near a
// rent, so what a random pick costs is printed beside every number. Reads the database only.
import type { Profile } from "@tokyo/shared";
import type { Pool } from "pg";

import { Scorer } from "../../../../shared/dist/engine/homes/candidates.js";
import { sqmPerPerson } from "../../../../shared/dist/engine/homes/party.js";
import type { Ranking } from "../../../../shared/dist/engine/homes/recommend.js";
import { houseOfUnit } from "../../../../shared/dist/engine/homes/utility.js";
import { createRandom } from "../../homes/sample/random.js";
import { mean } from "../../lib/stats.js";
import { inPart, type Part } from "../simulate/parts.js";
import { makeRequests } from "./make-requests.js";
import { openWorld, searchHomes } from "./request-checks.js";
import { loadRequests, type RequestCase } from "./requests.js";
import { beliefIn, rankingIn } from "./users.js";

const RENTERS = 200;
const MIN_HOMES = 10;
const NEWER_YEARS = 10;
const ORDINARY_MONTHS = 12;
const PICKS = 3;
const FIRST_PAGE = 20;
export const FRESH_SEEDS = "crowd-1,crowd-2,crowd-3";
const TWELVE = "the twelve";

const WHO = ["crowd", "top 3", "top 20", "random"] as const;
type Who = (typeof WHO)[number];

// NaN where no advert says.
interface Homes {
  paid: number;
  newer: number;
  sqmEach: number;
  minutes: number;
}

export interface RealRow {
  id: string;
  set: string;
  kind: string;
  // One-off costs weigh most on a short stay, and the surveyed renters had ordinary leases.
  isShortStay: boolean;
  budgetYen: number;
  fitting: number;
  // The dearest home that fits, as a share of the budget: the most anyone could spend.
  most: number;
  homes: Record<Who, Homes>;
}

const known = (values: readonly number[]): number =>
  mean(values.filter((value) => Number.isFinite(value)));

function kindOf({ home }: Profile): string {
  const people = home?.party?.people ?? 1;
  if (people === 1) return "one person";
  if (home?.party?.ownDoors) return "friends";
  return people === 2 ? "couple" : "family";
}

function describe(ranking: Ranking, budgetYen: number, chosen: readonly number[]): Homes {
  const { scene } = ranking;
  const { units, search, screened } = scene;
  const { catalog, party, travel, thisYear } = search;
  const of = (value: (unit: number) => number): number => known(chosen.map(value));
  return {
    paid: of((u) => 1 - units.savedYen[u]! / budgetYen),
    newer: of((u) => {
      const built = catalog.houses.numbers.yearBuilt[houseOfUnit(scene, u)]!;
      return built > 0 ? Number(built >= thisYear - NEWER_YEARS) : NaN;
    }),
    sqmEach: of((u) => {
      const kind = catalog.houses.numbers.kind[houseOfUnit(scene, u)]!;
      const rooms = (units.group[u] ?? [units.position[u]!]).map((p) => screened.rooms[p]!);
      return Math.min(
        ...rooms.map((room) =>
          sqmPerPerson(
            party,
            kind,
            catalog.rooms.numbers.sizeSqm[room]!,
            catalog.rooms.info[room]!.bedrooms,
          ),
        ),
      );
    }),
    minutes: of((u) => known(travel.used.map((minutes) => minutes[houseOfUnit(scene, u)]!))),
  };
}

async function measureRequest(
  pool: Pool,
  opened: Awaited<ReturnType<typeof openWorld>>,
  request: RequestCase,
  set: string,
): Promise<RealRow | null> {
  const { profile, engine, inventory } = await searchHomes(pool, opened, request);
  const ranking = rankingIn(engine, inventory);
  const { scene, order } = ranking;
  if (order.length < MIN_HOMES || !profile.budget) return null;
  const { units } = scene;
  const budgetYen = profile.budget.value;
  const random = createRandom(1);
  const { belief } = beliefIn(engine);
  const scorer = new Scorer(scene);
  const crowd = Array.from({ length: RENTERS }, () => {
    const values = scorer.forParticle(belief, random.int(belief.n));
    let best = 0;
    for (let u = 1; u < values.length; u++) if (values[u]! > values[best]!) best = u;
    return best;
  });
  // A building first, then a room in it, so big buildings do not count more.
  const any = order.map(({ building }) => {
    const from = units.start[building]!;
    return from + random.int(units.start[building + 1]! - from);
  });
  const ours = order.map(({ unit }) => unit);
  const chosen: Record<Who, number[]> = {
    crowd,
    "top 3": ours.slice(0, PICKS),
    "top 20": ours.slice(0, FIRST_PAGE),
    random: any,
  };
  const least = units.savedYen.subarray(0, units.count).reduce((a, b) => Math.min(a, b));
  return {
    id: request.id,
    set,
    kind: kindOf(profile),
    isShortStay: (profile.home?.stayMonths ?? ORDINARY_MONTHS) < ORDINARY_MONTHS,
    budgetYen,
    fitting: order.length,
    most: 1 - least / budgetYen,
    homes: Object.fromEntries(
      WHO.map((who) => [who, describe(ranking, budgetYen, chosen[who])]),
    ) as Record<Who, Homes>,
  };
}

// One entry for each request, null where too few homes fit to choose from.
export async function measureRealCrowd(
  pool: Pool,
  part: Part,
  seeds: readonly string[],
): Promise<(RealRow | null)[]> {
  const opened = await openWorld(pool, false);
  const { stored, stations } = opened;
  if (stored.houses.length === 0) throw new Error("No stored homes to choose from.");
  const today = new Date().toISOString().slice(0, 10);
  const market = { houses: stored.houses, rooms: stored.rooms, stations, today };
  const cases = [
    ...loadRequests().map((request) => ({ set: TWELVE, request })),
    ...seeds.flatMap((seed) =>
      makeRequests({ ...market, seed }).map((request) => ({ set: seed, request })),
    ),
  ];
  const rows: (RealRow | null)[] = [];
  for (const [i, { set, request }] of cases.entries()) {
    if (inPart(part, i)) rows.push(await measureRequest(pool, opened, request, set));
  }
  return rows;
}

const percent = (share: number): string =>
  (Number.isNaN(share) ? "-" : `${(100 * share).toFixed(0)}%`).padStart(6);
const whole = (value: number): string => (Number.isNaN(value) ? "-" : value.toFixed(0)).padStart(6);

function printGroup(name: string, rows: readonly RealRow[]): void {
  if (rows.length === 0) return;
  const most = percent(mean(rows.map((row) => row.most))).trim();
  console.log(`\n${name}: ${String(rows.length)} requests; the dearest home that fits ${most}`);
  for (const who of WHO) {
    const of = (value: (homes: Homes) => number): number =>
      known(rows.map((row) => value(row.homes[who])));
    console.log(
      `  ${who.padEnd(10)}` +
        percent(of((h) => h.paid)) +
        percent(of((h) => h.newer)).padStart(9) +
        whole(of((h) => h.sqmEach)).padStart(9) +
        whole(of((h) => h.minutes)).padStart(9),
    );
  }
}

export function reportRealCrowd(all: readonly (RealRow | null)[]): string[] {
  const rows = all.filter((row) => row !== null);
  console.log(
    `${String(rows.length)} requests, ${String(RENTERS)} renters each; ` +
      `${String(all.length - rows.length)} left out with under ${String(MIN_HOMES)} homes that fit`,
  );
  console.log("\nthe twelve: share of the budget paid, and share up to 10 years old");
  console.log(`${"".padEnd(20)} fit   most  |${WHO.map((who) => who.padStart(15)).join("")}`);
  for (const row of rows.filter(({ set }) => set === TWELVE)) {
    const pair = ({ paid, newer }: Homes): string => (percent(paid) + percent(newer)).padStart(15);
    console.log(
      row.id.padEnd(20) +
        String(row.fitting).padStart(4) +
        percent(row.most).padStart(7) +
        "  |" +
        WHO.map((who) => pair(row.homes[who])).join(""),
    );
  }
  console.log("\nof the budget, up to 10 years old, m² each, minutes one way");
  for (const kind of ["one person", "couple", "family", "friends"]) {
    printGroup(
      kind,
      rows.filter((row) => row.kind === kind),
    );
  }
  for (const set of new Set(rows.map((row) => row.set))) {
    printGroup(
      set,
      rows.filter((row) => row.set === set),
    );
  }
  printGroup(
    "a stay under a year",
    rows.filter((row) => row.isShortStay),
  );
  printGroup(
    "a year or more, or not said",
    rows.filter((row) => !row.isShortStay),
  );
  printGroup("everyone", rows);
  return failuresOf(rows);
}

const LOW = 0.85;
const HIGH = 0.97;

function failuresOf(rows: readonly RealRow[]): string[] {
  const of = (who: Who, key: keyof Homes): number => known(rows.map((row) => row.homes[who][key]));
  const failures: string[] = [];
  for (const who of ["crowd", "top 20"] as const) {
    const paid = of(who, "paid");
    if (paid < LOW || paid > HIGH)
      failures.push(`${who}: pays ${percent(paid).trim()} of the budget, not 85-97%`);
    if (of(who, "newer") <= of("random", "newer"))
      failures.push(`${who}: newer buildings no more often than a random pick`);
  }
  return failures;
}
