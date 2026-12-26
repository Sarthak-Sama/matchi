import type { HuntBrief } from "../contracts/hunt.js";

export interface StationPlace {
  stationGroupId: string;
  nameJa: string;
  nameEn: string | null;
  wardCode: string | null;
}

export interface WardChoice {
  wards: string[];
  stations: { stationGroupId: string; minutesByPerson: Record<number, number> }[];
  why: "destinations" | "places" | "liked_areas" | "anywhere";
}

// times: destination station group id to train minutes per station group id.
export function wardsFor(
  brief: HuntBrief,
  stations: readonly StationPlace[],
  times: Readonly<Record<string, Readonly<Record<string, number>>>>,
  likedWards: readonly string[],
): WardChoice {
  void [brief, stations, times];
  return { wards: [...likedWards], stations: [], why: "anywhere" };
}
