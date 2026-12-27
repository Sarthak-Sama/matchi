import type { SourceRecord } from "../../contracts/homes.js";
import type { HomeGate } from "../types.js";
import { CHECKED_OPEN, SHARE_HOUSE, STATUS_UNKNOWN, type Catalog } from "./inventory.js";
import { DAY_MS } from "./party.js";

const MINUTE_MS = 60_000;
const BAIT_RISK = 0.5;
const BAIT_CHECK_MS = 6 * 60 * MINUTE_MS;
const ADVERT_FRESH_MS = 7 * DAY_MS;
const OPENED_TODAY_MS = DAY_MS;
// Some pages still carry an opening date from last year: free, perhaps, but nobody has said so.
const OLD_OPENING_MS = 90 * DAY_MS;

const within = (at: number, now: number, limit: number): boolean => now - at <= limit;

export function isReportedGone(catalog: Catalog, room: number): boolean {
  const { times, numbers } = catalog.rooms;
  const reported = times.reportedGoneAt[room]!;
  if (Number.isNaN(reported)) return false;
  return !(numbers.check[room] === CHECKED_OPEN && times.checkedAt[room]! > reported);
}

// When the home was last known to be free: seen by us, or a check that passed.
export function lastConfirmedAt(catalog: Catalog, room: number): number {
  const { times, numbers } = catalog.rooms;
  const seen = times.lastSeenAt[room]!;
  const checked = numbers.check[room] === CHECKED_OPEN ? times.checkedAt[room]! : NaN;
  return checked > seen || Number.isNaN(seen) ? checked : seen;
}

export const sourceOf = (catalog: Catalog, room: number): SourceRecord | undefined =>
  catalog.sources[catalog.houses.numbers.source[catalog.roomHouse[room]!]!];

// Why this home can't be a pick yet, whatever its rank.
export function gateOf(catalog: Catalog, room: number, now: number): HomeGate | null {
  const { times, numbers, info } = catalog.rooms;
  if (isReportedGone(catalog, room)) return "reported_gone";
  const source = sourceOf(catalog, room);
  const maxAge = (source?.checkMaxAgeMinutes ?? 0) * MINUTE_MS;
  const checkedAt = numbers.check[room] === CHECKED_OPEN ? times.checkedAt[room]! : NaN;
  if (numbers.baitRisk[room]! >= BAIT_RISK && !within(checkedAt, now, BAIT_CHECK_MS)) return "bait";
  const isPassedOn = source?.kind === "agent" || source?.kind === "portal";
  const isChecked = within(checkedAt, now, maxAge);
  // Reading an advert again shows only that it is still up, not that its owner still offers the home.
  if (isChecked && !isPassedOn) return null;
  if (!isChecked) {
    if (numbers.status[room] === STATUS_UNKNOWN) return "unchecked";
    if (now - times.availableFrom[room]! > OLD_OPENING_MS) return "unchecked";
  }

  const seenAt = times.lastSeenAt[room]!;
  const isShareHouse = catalog.houses.numbers.kind[catalog.roomHouse[room]!] === SHARE_HOUSE;
  switch (source?.kind) {
    case "sample":
    case "owner":
      return within(seenAt, now, maxAge) ? null : "unchecked";
    case "member":
      return within(seenAt, now, OPENED_TODAY_MS) ? null : "unchecked";
    case "agent":
    case "portal": {
      if (isShareHouse || info[room]!.advertiser === null) return "portal_only";
      const fresh =
        within(times.advertUpdatedAt[room]!, now, ADVERT_FRESH_MS) &&
        within(seenAt, now, OPENED_TODAY_MS);
      return fresh ? null : "unchecked";
    }
    default:
      return "unchecked";
  }
}
