import { haversineMeters, OFFPEAK_WAIT_MINUTES, PEAK_WAIT_MINUTES } from "@tokyo/shared";

import { normalizeStationName } from "../import-mlit/station-merge.js";
import { planLineLinks } from "../import-transit/fallback-topology.js";
import type { TopologyStation } from "../import-transit/fallback-topology.js";
import type { NewRideEdge } from "../import-transit/ride-edges.js";
import type { RailMode } from "../stage-mlit/rail-mode.js";

export type TrainKind = "express" | "jr" | "private" | "slow";

type Stops = readonly string[];

export interface WiderService {
  readonly id: string;
  readonly operator: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly speed: TrainKind;
  // Where the fast trains stop running, or crawl, in the morning.
  readonly peakSpeed?: TrainKind;
  readonly stops: Stops;
}

// data/wider-rail.json. Stops are written from the centre outward, as MLIT N02 names them.
export interface WiderRail {
  // Lines whose stations don't form one simple chain.
  readonly chains: Readonly<Record<string, readonly Stops[]>>;
  readonly services: readonly WiderService[];
}

type Written<T> = Omit<T, "stops"> & { stops: string };

export function parseWiderRail(text: string): WiderRail {
  const { chains, services } = JSON.parse(text) as {
    chains: Record<string, string[]>;
    services: Written<WiderService>[];
  };
  const unknown = services.find(
    ({ speed, peakSpeed = speed }) => !(speed in PACE.kmh && peakSpeed in PACE.kmh),
  );
  if (unknown) throw new Error(`${unknown.id}: no such speed`);
  return {
    chains: Object.fromEntries(
      Object.entries(chains).map(([line, all]) => [line, all.map((stops) => stops.split(" "))]),
    ),
    services: services.map((service) => ({ ...service, stops: service.stops.split(" ") })),
  };
}

export interface NetworkStation extends TopologyStation {
  readonly isInWards: boolean;
}

export interface WiderLine {
  readonly railLineId: string;
  readonly mode: RailMode;
  readonly members: readonly NetworkStation[];
}

export interface Pace {
  // Along straight lines between stops, so a little under the train's own speed.
  readonly kmh: Readonly<Record<TrainKind, number>>;
  // Slowing down, standing and pulling away.
  readonly stopMinutes: number;
}

// Fitted to weekday journeys, see "Around the wards" in docs/DATA-SOURCES.md.
export const PACE: Pace = {
  kmh: { express: 75, jr: 60, private: 65, slow: 50 },
  stopMinutes: 1.2,
};

const LONGEST_HOP_M = 16_000;

export function rideMinutes(metres: number, kind: TrainKind, pace: Pace): number {
  return (metres / 1000 / pace.kmh[kind]) * 60 + pace.stopMinutes;
}

const metresBetween = (a: TopologyStation, b: TopologyStation): number =>
  haversineMeters(a.lat, a.lon, b.lat, b.lon);

export const stationKey = (name: string): string =>
  normalizeStationName(name.normalize("NFKC")).replace(/[ケヶ]/gu, "ヶ");

export function byStationName(
  stations: readonly NetworkStation[],
): ReadonlyMap<string, readonly NetworkStation[]> {
  const byName = new Map<string, NetworkStation[]>();
  for (const station of stations) {
    const key = stationKey(station.nameJa);
    byName.set(key, [...(byName.get(key) ?? []), station]);
  }
  return byName;
}

// Two stations can share a name, such as 霞ヶ関: the one meant is nearest to the stop before it.
export function resolveStopNames(
  label: string,
  names: readonly string[],
  byName: ReadonlyMap<string, readonly NetworkStation[]>,
): NetworkStation[] {
  const options = names.map((name) => {
    const found = byName.get(stationKey(name));
    if (!found) throw new Error(`${label}: no station is called "${name}"`);
    return found;
  });
  let near = options.find((found) => found.length === 1)?.[0] ?? options[0]![0]!;
  return options.map((found, i) => {
    const [station] = [...found].sort((a, b) => metresBetween(a, near) - metresBetween(b, near));
    if (i > 0 && metresBetween(station!, near) > LONGEST_HOP_M) {
      throw new Error(`${label}: "${names[i]!}" is too far from the stop before it`);
    }
    near = station!;
    return station!;
  });
}

function edge(
  railLineId: string,
  from: NetworkStation,
  to: NetworkStation,
  minutes: number,
  peakMinutes = minutes,
): NewRideEdge {
  return {
    fromStationGroupId: from.stationGroupId,
    toStationGroupId: to.stationGroupId,
    railLineId,
    edgeType: "ride",
    peakTravelMinutes: peakMinutes,
    offpeakTravelMinutes: minutes,
    peakWaitMinutes: PEAK_WAIT_MINUTES,
    offpeakWaitMinutes: OFFPEAK_WAIT_MINUTES,
    confidence: "low",
  };
}

// The stopping trains of a line, on the part of it outside the wards.
export function lineEdges(
  line: WiderLine,
  chains: readonly (readonly string[])[] | undefined,
  byName: ReadonlyMap<string, readonly NetworkStation[]>,
  pace: Pace = PACE,
): NewRideEdge[] {
  const byId = new Map(line.members.map((station) => [station.stationGroupId, station]));
  const pairs = chains
    ? chains.flatMap((names) => {
        const stops = resolveStopNames(line.railLineId, names, byName);
        return stops.slice(1).map((to, i) => [stops[i]!, to] as const);
      })
    : planLineLinks(line.railLineId, line.members, line.members, { loops: [], ordered: {} }).map(
        ({ fromId, toId }) => [byId.get(fromId)!, byId.get(toId)!] as const,
      );
  const kind = line.mode === "monorail" || line.mode === "local_rail" ? "slow" : "private";
  return pairs
    .filter(([a, b]) => !a.isInWards || !b.isInWards)
    .flatMap(([a, b]) => {
      const minutes = rideMinutes(metresBetween(a, b), kind, pace);
      return [edge(line.railLineId, a, b, minutes), edge(line.railLineId, b, a, minutes)];
    });
}

export const homewardId = (serviceId: string): string => `${serviceId}:in`;

// A fast or through train. Every stop inside the wards leads straight to the first one outside,
// so these trains never change a journey between two stations inside. Each direction is a line of
// its own, or a train could turn round without a wait.
export function serviceEdges(
  { id, speed, peakSpeed = speed, stops: names }: WiderService,
  byName: ReadonlyMap<string, readonly NetworkStation[]>,
  pace: Pace = PACE,
): NewRideEdge[] {
  const stops = resolveStopNames(id, names, byName);
  const first = stops.findIndex((station) => !station.isInWards);
  if (first < 0 || stops.slice(first).some((station) => station.isInWards)) {
    throw new Error(`${id}: stops must run from the wards outward and end outside them`);
  }
  const hop = (i: number, kind: TrainKind): number =>
    rideMinutes(metresBetween(stops[i - 1]!, stops[i]!), kind, pace);
  const edges: NewRideEdge[] = [];
  let minutes = 0;
  let peakMinutes = 0;
  for (let i = first; i > 0; i--) {
    minutes += hop(i, speed);
    peakMinutes += hop(i, peakSpeed);
    edges.push(edge(id, stops[i - 1]!, stops[first]!, minutes, peakMinutes));
  }
  for (let i = first + 1; i < stops.length; i++) {
    const [from, to, ride, peakRide] = [stops[i - 1]!, stops[i]!, hop(i, speed), hop(i, peakSpeed)];
    edges.push(edge(id, from, to, ride, peakRide));
    edges.push(edge(homewardId(id), to, from, ride, peakRide));
  }
  return edges;
}
