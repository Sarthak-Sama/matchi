// The test requests: the twelve invented people, and what both they and fresh ones share.
import { readFileSync } from "node:fs";

import { ProfileSchema } from "@tokyo/shared";
import type { Profile, RoomRecord } from "@tokyo/shared";

import { evalPath } from "../repo.js";

export interface RequestCase {
  id: string;
  // The kind of request results are listed by.
  who: string;
  // The same request said three ways, for checking what the chat model makes of it.
  phrasings?: { en: string; ja: string; voice: string };
  // Wishes about the neighbourhood, which the area engine takes as evidence.
  areaWishes?: string[];
  // Destinations are named by station: an anchor's label is the station's name.
  profile: Profile;
}

export function loadRequests(): RequestCase[] {
  const cases = JSON.parse(readFileSync(evalPath("homes/requests.json"), "utf8")) as RequestCase[];
  return cases.map((entry) => ({ ...entry, profile: ProfileSchema.parse(entry.profile) }));
}

export interface StationName {
  stationGroupId: string;
  nameEn: string;
  nameJa: string;
  lines: number;
}

export const nameKey = (name: string): string =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

// Several groups can share a name; the one with the most lines is the one people mean.
export function findStation(stations: readonly StationName[], name: string): StationName {
  const key = nameKey(name);
  const [best] = stations
    .filter((s) => nameKey(s.nameEn) === key || nameKey(s.nameJa) === key)
    .sort((a, b) => b.lines - a.lines);
  if (!best) throw new Error(`No station called ${name}`);
  return best;
}

export const withStations = (profile: Profile, stations: readonly StationName[]): Profile => ({
  ...profile,
  anchors: profile.anchors.map((anchor) => ({
    ...anchor,
    stationId: anchor.stationId ?? findStation(stations, anchor.label).stationGroupId,
  })),
});

export const bedroomCount = (room: RoomRecord): number =>
  Number.parseInt(room.layout ?? "", 10) || room.bedrooms.length || 1;

// Rent, common fee and flat utilities, where known, for a stay of this many months.
export function knownMonthlyYen(room: RoomRecord, months: number): number {
  const term = room.rentTerms.find(
    (t) => months >= t.fromMonths && (t.toMonths === null || months <= t.toMonths),
  );
  const fees = [room.fees.common, room.fees.utilities].reduce(
    (sum, fee) => sum + (fee.state === "known" ? fee.yen : 0),
    0,
  );
  return (term?.rentYen ?? room.rentYen ?? 0) + (term?.monthlyFeesYen ?? fees);
}
