import { DEFAULT_MAX_GAP_DAYS, type Bedroom } from "../../contracts/homes.js";
import type { Profile } from "../types.js";
import { SHARE_HOUSE } from "./inventory.js";

export const DAY_MS = 86_400_000;
const SQM_PER_TATAMI = 1.62;
// Without the size of each bedroom: how much of a flat the bedrooms take together.
const BEDROOM_SHARE = 0.7;

export interface Party {
  people: number;
  // Each person needs a door of their own, and pays their own share.
  ownDoors: boolean;
  bedrooms: number;
  // A bed in a room shared with strangers is offered only to someone who said they don't mind.
  sharedRoomOk: boolean;
  maxGapMs: number;
  // Stated yen for one yen of one payer. Everything the belief sees is in the yen the budget was
  // stated in, because its weights are shares of that budget.
  unit: number;
  // Every person's hours are added up, then divided by this.
  commuters: number;
}

export function readParty(profile: Profile): Party {
  const party = profile.home?.party;
  const people = party?.people ?? 1;
  const ownDoors = people > 1 && party?.ownDoors === true;
  const each = party?.moneyIs === "each";
  const travellers = new Set(profile.anchors.map((anchor) => anchor.person ?? 1)).size;
  return {
    people,
    ownDoors,
    bedrooms: ownDoors
      ? Math.max(people, party?.bedrooms ?? 0)
      : (party?.bedrooms ?? Math.ceil(people / 2)),
    sharedRoomOk: people === 1 && party?.ownDoors === false,
    maxGapMs: (party?.maxGapDays ?? DEFAULT_MAX_GAP_DAYS) * DAY_MS,
    unit: unitOf(people, ownDoors, each),
    commuters: commutersOf(people, ownDoors, travellers),
  };
}

function unitOf(people: number, ownDoors: boolean, each: boolean): number {
  if (ownDoors) return each ? 1 : people;
  return each ? 1 / people : 1;
}

// Friends average over everyone, with or without a destination. In a household only the people who
// travel count: a child at home does not make a parent's hour cheaper.
function commutersOf(people: number, ownDoors: boolean, travellers: number): number {
  if (people === 1) return 1;
  return ownDoors ? people : Math.max(1, travellers);
}

// In a share house each friend rents a room; a flat is one bill for all of them.
export const sharedBy = (party: Party, kind: number): number =>
  party.ownDoors && kind !== SHARE_HOUSE ? party.people : 1;

const PLAIN_KITCHEN = /^\d+K$/;
const NEWER_2K_ODDS = 0.02;
const OLDER_2K_ODDS = 0.8;
const LARGER_ODDS = 0.75;
const NEWER_YEARS = 20;

// How likely every person gets a bedroom reached without crossing another: 0 or 1 once the plan
// is read, the odds from real floor plans until then.
export function doorOdds(
  people: number,
  bedrooms: readonly Bedroom[],
  count: number,
  layout: string | null,
  age: number,
): number {
  let own = 0;
  let through = 0;
  for (const bedroom of bedrooms) {
    if (bedroom.ownDoor === true) own++;
    if (bedroom.ownDoor === false) through++;
  }
  if (own >= people) return 1;
  if (count - through < people) return 0;
  if (!PLAIN_KITCHEN.test(layout ?? "")) return LARGER_ODDS;
  return age <= NEWER_YEARS ? NEWER_2K_ODDS : OLDER_2K_ODDS;
}

// The space one person has to themselves; for friends, the smallest bedroom any of them gets.
export function sqmPerPerson(
  party: Party,
  kind: number,
  sizeSqm: number,
  bedrooms: readonly Bedroom[],
): number {
  if (kind === SHARE_HOUSE)
    return sizeOfRoom(sizeSqm, bedrooms) / (party.ownDoors ? 1 : party.people);
  if (!party.ownDoors) return sizeSqm / party.people;
  const sizes = bedrooms
    .filter((bedroom) => bedroom.ownDoor !== false && bedroom.tatami !== null)
    .map((bedroom) => bedroom.tatami! * SQM_PER_TATAMI)
    .sort((a, b) => b - a);
  return sizes[party.people - 1] ?? (sizeSqm * BEDROOM_SHARE) / party.people;
}

function sizeOfRoom(sizeSqm: number, bedrooms: readonly Bedroom[]): number {
  if (sizeSqm > 0) return sizeSqm;
  const tatami = bedrooms[0]?.tatami;
  return tatami ? tatami * SQM_PER_TATAMI : NaN;
}

const POOL_EXTRA = 3;

// Every way for `people` to take different rooms of one house that open close enough together.
// Values are what each room is worth to one person; only the best rooms are paired. A room that
// only fits early or late openings still gets its best partners, so the dates never hide a pair.
export function roomGroups(
  positions: readonly number[],
  people: number,
  maxGapMs: number,
  valueOf: (position: number) => number,
  opensAt: (position: number) => number,
): number[][] {
  const byValue = [...positions].sort((a, b) => valueOf(b) - valueOf(a) || a - b);
  const seen = new Set<string>();
  const groups: number[][] = [];
  for (const first of byValue) {
    const start = opensAt(first);
    const partners = byValue
      .filter((p) => p !== first && opensAt(p) >= start && opensAt(p) - start <= maxGapMs)
      .slice(0, people - 1 + POOL_EXTRA);
    for (const others of choose(partners, people - 1)) {
      const group = [first, ...others].sort((a, b) => valueOf(b) - valueOf(a) || a - b);
      const key = [...group].sort((a, b) => a - b).join();
      if (seen.has(key)) continue;
      seen.add(key);
      groups.push(group);
    }
  }
  return groups;
}

function choose(items: readonly number[], count: number): number[][] {
  if (count === 0) return [[]];
  return items.flatMap((item, index) =>
    choose(items.slice(index + 1), count - 1).map((rest) => [item, ...rest]),
  );
}
