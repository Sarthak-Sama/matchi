import type { Destination, HuntBrief } from "../contracts/hunt.js";
import { DEFAULT_MAX_GAP_DAYS, type Party } from "../contracts/homes.js";
import { haversineMeters } from "../domain/geo.js";
import type { Profile } from "../engine/contract/profile.js";

export interface StationPlace {
  stationGroupId: string;
  nameJa: string;
  nameEn: string | null;
  wardCode: string | null;
  // Wards this close to the station, itself included, for "within a walk of" a named place.
  nearWards?: { wardCode: string; metres: number }[];
  lat?: number;
  lon?: number;
}

export interface WardChoice {
  wards: string[];
  stations: { stationGroupId: string; minutesByPerson: Record<number, number> }[];
  // "closest": no station suits everyone, so these come nearest to it.
  why: "destinations" | "places" | "liked_areas" | "anywhere" | "closest";
  unmatchedPlaces?: string[];
}

type Times = Readonly<Record<string, Readonly<Record<string, number>>>>;

const WALK_MINUTES = 10;
const TRAIN_MINUTES = 30;
const WALK_METRES_A_MINUTE = 80;
const LIKED_WARDS = 6;
// When nothing suits everyone, stations this far behind the best one are kept too.
const NEARLY_AS_CLOSE_MINUTES = 5;

interface Commute {
  person: number;
  trainAllowed: number;
  minutes: Readonly<Record<string, number>>;
}

interface Reached {
  station: StationPlace;
  // Door to door: the train time and the walk. The longest of a person's trips.
  minutesByPerson: Record<number, number>;
  // Minutes over the limit for whoever is worst off. Zero or less suits everyone.
  excess: number;
}

function commutesOf(brief: HuntBrief, times: Times): Commute[] {
  return brief.anchors.flatMap(({ person, to, maxMinutes }) => {
    const minutes = to.stationGroupId === undefined ? undefined : times[to.stationGroupId];
    if (minutes === undefined) return [];
    const trainAllowed = maxMinutes === null ? TRAIN_MINUTES : maxMinutes - WALK_MINUTES;
    return [{ person, trainAllowed, minutes }];
  });
}

function reach(station: StationPlace, commutes: readonly Commute[]): Reached | null {
  const minutesByPerson: Record<number, number> = {};
  let excess = -Infinity;
  for (const { person, trainAllowed, minutes } of commutes) {
    const train = minutes[station.stationGroupId];
    if (train === undefined) return null;
    const door = Math.round(train + WALK_MINUTES);
    minutesByPerson[person] = Math.max(minutesByPerson[person] ?? 0, door);
    excess = Math.max(excess, train - trainAllowed);
  }
  return { station, minutesByPerson, excess };
}

// Ward codes, the one named most often first.
function byCount(codes: readonly (string | null)[]): string[] {
  const counts = new Map<string, number>();
  for (const code of codes) {
    if (code !== null) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b)).map(([code]) => code);
}

const nameKey = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s'’-]/g, "")
    .replace(/(駅|station)$/, "");

// Stations called this in Japanese or English, with or without "駅" or "station".
export function stationsNamed(name: string, stations: readonly StationPlace[]): StationPlace[] {
  const key = nameKey(name);
  return stations.filter(
    (s) => nameKey(s.nameJa) === key || (s.nameEn !== null && nameKey(s.nameEn) === key),
  );
}

type Point = Pick<StationPlace, "lat" | "lon">;
type WantedPlace = Pick<HuntBrief["places"][number], "name" | "withinKm">;

function stationsWithin(
  km: number,
  middles: readonly Point[],
  stations: readonly StationPlace[],
): StationPlace[] {
  const metresTo = ({ lat, lon }: StationPlace): number =>
    Math.min(
      ...middles.map((at) => haversineMeters(at.lat ?? NaN, at.lon ?? NaN, lat ?? NaN, lon ?? NaN)),
    );
  return stations.filter((station) => metresTo(station) <= km * 1000);
}

function stationsAt(
  { name, withinKm }: WantedPlace,
  stations: readonly StationPlace[],
): StationPlace[] {
  const named = stationsNamed(name, stations);
  return withinKm && named.length > 0 ? stationsWithin(withinKm, named, stations) : named;
}

// The stations each named place means, as the ranking wants them.
export const placeStationsOf = (
  places: readonly WantedPlace[],
  stations: readonly StationPlace[],
): Record<string, string[]> =>
  Object.fromEntries(
    places.map((place) => [
      place.name,
      stationsAt(place, stations).map(({ stationGroupId }) => stationGroupId),
    ]),
  );

const RING_KM = [2, 4, 7, 10] as const;

// The stations a little further out than the named places and areas, in growing rings.
export function placeRingsOf(
  places: readonly WantedPlace[],
  stations: readonly StationPlace[],
  areas: readonly Point[] = [],
): { km: number; stations: string[] }[] {
  const middles = [...places.flatMap(({ name }) => stationsNamed(name, stations)), ...areas];
  if (middles.length === 0) return [];
  const reached = Math.max(0, ...places.map((place) => place.withinKm ?? 0));
  return RING_KM.filter((km) => km > reached).map((km) => ({
    km,
    stations: stationsWithin(km, middles, stations).map(({ stationGroupId }) => stationGroupId),
  }));
}

const worst = (reached: Reached): number => Math.max(0, ...Object.values(reached.minutesByPerson));

function choice(why: WardChoice["why"], wards: string[], reached: readonly Reached[]): WardChoice {
  const stations = [...reached]
    .sort((a, b) => worst(a) - worst(b))
    .map(({ station, minutesByPerson }) => ({
      stationGroupId: station.stationGroupId,
      minutesByPerson,
    }));
  return { wards, stations, why };
}

const withoutMinutes = (station: StationPlace): Reached => ({
  station,
  minutesByPerson: {},
  excess: 0,
});

function atPlaces(
  places: HuntBrief["places"],
  stations: readonly StationPlace[],
  commutes: readonly Commute[],
): { found: WardChoice | null; unmatched: string[] } {
  const matched = new Map<string, StationPlace>();
  const nearby: string[] = [];
  const unmatched: string[] = [];
  for (const place of places) {
    const { name, maxWalk } = place;
    const here = stationsAt(place, stations);
    if (here.length === 0) unmatched.push(name);
    for (const station of here) {
      matched.set(station.stationGroupId, station);
      const inReach = station.nearWards?.filter((w) => w.metres <= maxWalk * WALK_METRES_A_MINUTE);
      nearby.push(...(inReach ?? []).map((w) => w.wardCode));
    }
  }
  if (matched.size === 0) return { found: null, unmatched };
  const own = byCount([...matched.values()].map((s) => s.wardCode));
  const wards = [...own, ...byCount(nearby).filter((code) => !own.includes(code))];
  // A named place is where they want to live, so a long commute only shows in the minutes.
  const reached = [...matched.values()].map((s) => reach(s, commutes) ?? withoutMinutes(s));
  return { found: choice("places", wards, reached), unmatched };
}

function byCommute(
  stations: readonly StationPlace[],
  commutes: readonly Commute[],
): WardChoice | null {
  const reached = stations.flatMap((s) => reach(s, commutes) ?? []);
  if (reached.length === 0) return null;
  const suiting = reached.filter((r) => r.excess <= 0);
  if (suiting.length > 0) {
    return choice("destinations", byCount(suiting.map((r) => r.station.wardCode)), suiting);
  }
  const least = Math.min(...reached.map((r) => r.excess));
  const nearest = reached
    .filter((r) => r.excess <= least + NEARLY_AS_CLOSE_MINUTES)
    .sort((a, b) => a.excess - b.excess);
  const wards = nearest.flatMap((r) => r.station.wardCode ?? []);
  return choice("closest", [...new Set(wards)], nearest);
}

function withoutCommute(
  stations: readonly StationPlace[],
  likedWards: readonly string[],
): WardChoice {
  const liked = likedWards.slice(0, LIKED_WARDS);
  if (liked.length > 0) {
    const there = stations.filter((s) => s.wardCode !== null && liked.includes(s.wardCode));
    return choice("liked_areas", liked, there.map(withoutMinutes));
  }
  return choice("anywhere", byCount(stations.map((s) => s.wardCode)), stations.map(withoutMinutes));
}

// Neighbourhoods they named, with the places they named beside them.
function inWards(
  wards: readonly string[],
  places: WardChoice | null,
  stations: readonly StationPlace[],
  commutes: readonly Commute[],
): WardChoice {
  const there = stations
    .filter((s) => s.wardCode !== null && wards.includes(s.wardCode))
    .map((s) => reach(s, commutes) ?? withoutMinutes(s));
  const own = choice("places", [...new Set([...wards, ...(places?.wards ?? [])])], there);
  const known = new Set(own.stations.map((s) => s.stationGroupId));
  const beside = (places?.stations ?? []).filter((s) => !known.has(s.stationGroupId));
  return { ...own, stations: [...own.stations, ...beside] };
}

// times: destination station group id to train minutes per station group id.
export function wardsFor(
  brief: HuntBrief,
  stations: readonly StationPlace[],
  times: Times,
  likedWards: readonly string[],
  // Those of the neighbourhoods they want to live in.
  namedWards: readonly string[] = [],
): WardChoice {
  const commutes = commutesOf(brief, times);
  const places = atPlaces(brief.places, stations, commutes);
  const chosen =
    (namedWards.length > 0 ? inWards(namedWards, places.found, stations, commutes) : null) ??
    places.found ??
    (commutes.length > 0 ? byCommute(stations, commutes) : null) ??
    withoutCommute(stations, likedWards);
  return places.unmatched.length > 0 ? { ...chosen, unmatchedPlaces: places.unmatched } : chosen;
}

const ONE_PERSON: Party = { people: 1, moneyIs: "total", maxGapDays: DEFAULT_MAX_GAP_DAYS };

// destinations: by anchor id, where the caller knows better than the profile (station, names).
export function briefFromProfile(
  profile: Profile,
  destinations: Readonly<Record<string, Destination>> = {},
): HuntBrief {
  const home = profile.home;
  const party = home?.party ?? ONE_PERSON;
  const payers = party.moneyIs === "each" ? party.people : 1;
  const forEveryone = (limit: { value: number } | undefined): number | null =>
    limit === undefined ? null : Math.round(limit.value * payers);
  const anchors = profile.anchors.map((anchor) => ({
    person: anchor.person ?? 1,
    to: destinations[anchor.id] ?? {
      label: anchor.label,
      ...(anchor.stationId === undefined ? {} : { stationGroupId: anchor.stationId }),
      ...(anchor.point === undefined ? {} : { point: anchor.point }),
    },
    maxMinutes: anchor.cap?.value ?? profile.commuteCap?.value ?? null,
  }));
  return {
    anchors,
    places: home?.places ?? [],
    party,
    budgetYen: forEveryone(profile.budget),
    kinds: home?.types ?? [],
    ...(home?.layouts ? { layouts: home.layouts } : {}),
    stayMonths: home?.stayMonths ?? null,
    moveInBy: home?.moveInBy ?? null,
    moveInYen: forEveryone(home?.moveInBudget),
    wishes: home?.wishes ?? [],
    openWishes: home?.openWishes ?? [],
    style: [],
    wards: [],
  };
}
