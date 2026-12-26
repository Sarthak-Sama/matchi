import {
  HOME_TERMS,
  type HomeBreakdown,
  type HomeComparison,
  type HomeTerm,
  type HomeWhyNot,
  type Reason,
} from "../types.js";
import {
  houseIdOf,
  noisyOf,
  vectorOfPlace,
  type Place,
  type Ranking,
} from "./recommend.js";
import {
  BIT,
  bitCount,
  firstReason,
  minutesSd,
  mustFacts,
  payerYen,
  type Screened,
  type Search,
} from "./screen.js";
import { DAY_MS } from "./party.js";
import { FIRM_LIMIT_Z, anchorCaps } from "../firm-limits.js";
import { breakdownOf, subtractHome } from "./utility.js";

export const breakdownAt = (ranking: Ranking, place: Place): HomeBreakdown =>
  breakdownOf(vectorOfPlace(ranking, place), ranking.person);

const middlePlace = ({ order, columns }: Ranking): Place =>
  order[Math.floor((columns.length - 1) / 2)] ?? order[0]!;

function extreme(diff: HomeBreakdown, sign: 1 | -1): { term: HomeTerm; yen: number } | null {
  let found: { term: HomeTerm; yen: number } | null = null;
  for (const term of HOME_TERMS) {
    const yen = Math.round(diff[term]);
    if (sign * yen > 0 && (!found || sign * yen > sign * found.yen)) found = { term, yen };
  }
  return found;
}

// The strongest reason and the clearest compromise against the middle of the homes compared. A home
// that is worse at nothing is held against the next one down instead.
export function reasonsFor(
  ranking: Ranking,
  place: Place,
  breakdown: HomeBreakdown,
): { strongest: Reason | null; compromise: Reason | null } {
  const middle = subtractHome(breakdown, breakdownAt(ranking, middlePlace(ranking)));
  const strongest = extreme(middle, 1);
  const worst = extreme(middle, -1);
  const reason = (found: ReturnType<typeof extreme>, against: string | null): Reason | null =>
    found && { ...found, against };
  if (worst) return { strongest: reason(strongest, null), compromise: reason(worst, null) };
  const runnerUp = ranking.order[place.rank] ?? null;
  if (!runnerUp) return { strongest: reason(strongest, null), compromise: null };
  const behind = extreme(subtractHome(breakdown, breakdownAt(ranking, runnerUp)), -1);
  return {
    strongest: reason(strongest, null),
    compromise: reason(behind, houseIdOf(ranking, runnerUp)),
  };
}

function pBeats(ranking: Ranking, a: Place, b: Place): number {
  const { weights } = ranking.scene.search.belief;
  const ofA = noisyOf(ranking, a);
  const ofB = noisyOf(ranking, b);
  let p = 0;
  for (let i = 0; i < weights.length; i++) {
    if (ofA[i]! > ofB[i]!) p += weights[i]!;
    else if (ofA[i] === ofB[i]) p += weights[i]! / 2;
  }
  return Math.min(1, p);
}

export function compareHomes(ranking: Ranking, a: Place, b: Place): HomeComparison {
  return {
    a: houseIdOf(ranking, a),
    b: houseIdOf(ranking, b),
    diff: subtractHome(breakdownAt(ranking, a), breakdownAt(ranking, b)),
    pABeatsB: pBeats(ranking, a, b),
  };
}

// The room of a building that came closest to fitting, or -1 when none is open.
export function closestRoom(screened: Screened, building: number): number {
  let closest = -1;
  let fewest = Infinity;
  for (let p = screened.start[building]!; p < screened.start[building + 1]!; p++) {
    const failures = bitCount(screened.failed[p]!);
    if (failures < fewest) {
      fewest = failures;
      closest = p;
    }
  }
  return closest;
}

// How far over the limit, in the limit's own unit: yen for each payer, minutes, days or months.
function shortfall(search: Search, screened: Screened, p: number): number | null {
  const { profile, catalog, travel } = search;
  const room = screened.rooms[p]!;
  const house = catalog.roomHouse[room]!;
  const over = (value: number, limit: number | undefined): number | null =>
    limit === undefined || !(value > limit) ? null : Math.ceil(value - limit);
  const limitYen = (yen: number | undefined): number | undefined =>
    yen === undefined ? undefined : payerYen(search, yen);
  switch (firstReason(screened.failed[p]!)) {
    case "budget":
      return over(screened.monthlyYen[p]!, limitYen(profile.budget?.value));
    case "move_in_budget":
      return over(screened.cashYen[p]!, limitYen(profile.home?.moveInBudget?.value));
    case "move_in_date":
      return over(screened.opensAt[p]! / DAY_MS, search.moveInBy / DAY_MS);
    case "stay_length":
      return over(search.months, catalog.rooms.numbers.maxMonths[room]!);
    case "commute_cap": {
      const gaps = anchorCaps(profile).flatMap((cap, m) => {
        const minutes = travel.used[m]![house]!;
        const sure = minutes + FIRM_LIMIT_Z * minutesSd(search, house, minutes);
        return cap?.firm ? (over(sure, cap.value) ?? []) : [];
      });
      return gaps.length > 0 ? Math.max(...gaps) : null;
    }
    default:
      return null;
  }
}

export function whyExcluded(
  search: Search,
  screened: Screened,
  building: number,
  houseId: string,
): HomeWhyNot {
  const p = closestRoom(screened, building);
  if (p < 0) return { kind: "excluded", houseId, why: "closed", fact: null, by: null };
  const failed = screened.failed[p]!;
  if (failed === 0) {
    return { kind: "excluded", houseId, why: "not_enough_rooms", fact: null, by: null };
  }
  const why = firstReason(failed);
  const isMust = (BIT[why] & (BIT.must | BIT.too_small)) !== 0;
  const fact = isMust ? (mustFacts(search, screened.failedMusts[p]!)[0] ?? null) : null;
  return { kind: "excluded", houseId, why, fact, by: shortfall(search, screened, p) };
}

export function whyLower(
  ranking: Ranking,
  place: Place,
  top: Place | undefined,
  houseId: string,
): HomeWhyNot {
  const { rank, gate } = place;
  if (gate !== null) return { kind: "gated", houseId, rank, gate };
  const diff = top
    ? subtractHome(breakdownAt(ranking, top), breakdownAt(ranking, place))
    : breakdownAt(ranking, place);
  return {
    kind: "ranked_lower",
    houseId,
    rank,
    gapYen: Math.max(0, Math.round(diff.total)),
    term: extreme(diff, 1)?.term ?? "money",
    pWin: top ? pBeats(ranking, place, top) : 1,
  };
}
