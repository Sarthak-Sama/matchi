import { readFile } from "node:fs/promises";
import path from "node:path";

import { buildGraph, haversineMeters, reverseDijkstra } from "@tokyo/shared";
import type { RailEdgeRow } from "@tokyo/shared";
import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { loadEdges, loadTransferPenalty } from "./derive/access.js";
import { parseFeatureCollection } from "./import-mlit/geojson.js";
import type { GeoJSONFeature } from "./import-mlit/geojson.js";
import { railLineIdFor } from "./import-mlit/rail-lines.js";
import { mergeStations } from "./import-mlit/station-merge.js";
import { parseStations } from "./import-mlit/stations.js";
import type { ParsedStation } from "./import-mlit/stations.js";
import { fetchCandidateGroups, planGtfsFeed } from "./import-transit.js";
import type { NewRideEdge } from "./import-transit/ride-edges.js";
import { TRANSFER_WALK_RADIUS_M, walkMinutes } from "./import-transit/transfer-edges.js";
import {
  byStationName,
  homewardId,
  lineEdges,
  parseWiderRail,
  serviceEdges,
  stationKey,
} from "./import-wider-rail/network.js";
import type { NetworkStation, WiderLine, WiderRail } from "./import-wider-rail/network.js";
import { inChunks } from "./lib/chunks.js";
import { parseDateFlag, parseFlagValue, parseFlagValues, runImportCliIfMain } from "./lib/cli.js";
import { parseCsvRecords } from "./lib/csv.js";
import type { ImportResult } from "./lib/import-run.js";
import { classifyRailMode } from "./stage-mlit/rail-mode.js";
import type { RailMode } from "./stage-mlit/rail-mode.js";
import { centroidOfLineGeometry } from "./stage-mlit.js";

const TOKYO_STATION = { lat: 35.6812, lon: 139.7671 };
export const WIDER_RADIUS_KM = 40;
// A station whose platforms straddle the edge of the wards is the one already inside.
const SAME_STATION_M = 600;
const SAME_NAME_M = 2000;
// 大井競馬場前 stands a metre off the drawn quay, so import:mlit has no such station. It is no
// place outside the wards either, and adding it would change times inside them.
const OFF_THE_QUAY_M = 10;
const SOURCE = "mlit-n02";
const INSERT_CHUNK = 500;
const MIN_STATIONS = 100;

export interface WiderRailArgs {
  readonly stationsPath: string;
  readonly gtfsPaths: readonly string[];
  readonly sourceDate?: Date;
}

interface StationName {
  readonly nameJa: string;
  readonly nameEn: string;
  readonly lat: number;
  readonly lon: number;
}

export interface WiderStation extends NetworkStation {
  readonly nameEn: string;
}

interface RawStation extends ParsedStation {
  readonly railLineId: string;
  readonly mode: RailMode;
}

export interface Network {
  readonly stations: readonly WiderStation[];
  readonly all: readonly NetworkStation[];
  readonly lines: readonly (WiderLine & { operator: string; nameJa: string })[];
}

// Stations past the radius: names to know as out of reach, so 鎌倉 is not a town in Katsushika.
export function pastTheEdge(
  names: readonly StationName[],
  stations: readonly WiderStation[],
): WiderStation[] {
  const known = byStationName(stations);
  return names.flatMap(({ nameJa, nameEn, lat, lon }) => {
    const metres = haversineMeters(TOKYO_STATION.lat, TOKYO_STATION.lon, lat, lon);
    const isCovered = nearest(known.get(stationKey(nameJa)) ?? [], { lat, lon }, SAME_NAME_M);
    if (metres <= WIDER_RADIUS_KM * 1000 || isCovered) return [];
    const stationGroupId = `past-the-edge:${nameJa}:${lat.toFixed(3)},${lon.toFixed(3)}`;
    return [{ stationGroupId, nameJa, nameEn, lat, lon, isInWards: false }];
  });
}

function stationsInReach(features: readonly GeoJSONFeature[]): RawStation[] {
  return features.flatMap((feature, i) => {
    const text = (key: string): string => String(feature.properties?.[key] ?? "");
    const mode = classifyRailMode({
      railwayClass: text("N02_001"),
      operatorType: text("N02_002"),
      operator: text("N02_004"),
    });
    const point = centroidOfLineGeometry(feature.geometry as never);
    if (mode === null || point === null) return [];
    const [lon, lat] = point;
    const metres = haversineMeters(TOKYO_STATION.lat, TOKYO_STATION.lon, lat, lon);
    if (metres > WIDER_RADIUS_KM * 1000) return [];
    const [station] = parseStations([
      { ...feature, geometry: { type: "Point", coordinates: point } },
    ]);
    const railLineId = railLineIdFor(text("N02_004"), text("N02_003"));
    // N02 gives stations of one name and group on several lines the same code.
    return [{ ...station!, sourceId: `${station!.sourceId}-${String(i)}`, railLineId, mode }];
  });
}

const nearest = <T extends { lat: number; lon: number }>(
  options: readonly T[],
  { lat, lon }: { lat: number; lon: number },
  metres: number,
): T | undefined => {
  const away = (option: T): number => haversineMeters(option.lat, option.lon, lat, lon);
  const [best] = [...options].sort((a, b) => away(a) - away(b));
  return best && away(best) <= metres ? best : undefined;
};

async function onWardLand(
  client: PoolClient,
  stations: readonly RawStation[],
): Promise<ReadonlySet<string>> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT s.id FROM unnest($1::text[], $2::float8[], $3::float8[]) AS s(id, lon, lat)
     WHERE EXISTS (
       SELECT 1 FROM public.wards w
       WHERE ST_DWithin(
         w.geom::geography, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326)::geography, $4)
     )`,
    [
      stations.map((s) => s.sourceId),
      stations.map((s) => s.lon),
      stations.map((s) => s.lat),
      OFF_THE_QUAY_M,
    ],
  );
  return new Set(rows.map((row) => row.id));
}

// Everything within reach, told apart from the stations we already have inside the wards.
function planNetwork(
  inReach: readonly RawStation[],
  inTheWards: ReadonlySet<string>,
  inWards: readonly NetworkStation[],
  names: readonly StationName[],
): Network {
  const known = byStationName(inWards);
  const insideOf = (station: RawStation): NetworkStation | undefined =>
    nearest(known.get(stationKey(station.nameJa)) ?? [], station, SAME_STATION_M);

  const raw = inReach.filter((s) => insideOf(s) !== undefined || !inTheWards.has(s.sourceId));

  const stationOf = new Map<ParsedStation, NetworkStation>();
  const outside: RawStation[] = [];
  for (const station of raw) {
    const inside = insideOf(station);
    if (inside) stationOf.set(station, inside);
    else outside.push(station);
  }
  const unnamed: string[] = [];
  const stations = mergeStations(outside).map((group): WiderStation => {
    const { stationGroupId, nameJa, lat, lon } = group;
    const called = names.filter((name) => stationKey(name.nameJa) === stationKey(nameJa));
    const nameEn = nearest(called, group, SAME_NAME_M)?.nameEn;
    if (nameEn === undefined) unnamed.push(nameJa);
    const station = {
      stationGroupId,
      nameJa,
      nameEn: nameEn ?? nameJa,
      lat,
      lon,
      isInWards: false,
    };
    for (const member of group.members) stationOf.set(member, station);
    return station;
  });
  if (unnamed.length > 0) {
    throw new Error(
      `import:wider-rail — no English name for ${unnamed.join(", ")}. ` +
        "Add them to data/wider-station-names.csv.",
    );
  }

  const lines = new Map<string, Network["lines"][number] & { members: NetworkStation[] }>();
  for (const station of raw) {
    const { railLineId, mode, operator = "", lineNameJa = "" } = station;
    const line = lines.get(railLineId) ?? {
      railLineId,
      mode,
      operator,
      nameJa: lineNameJa,
      members: [],
    };
    const member = stationOf.get(station)!;
    if (!line.members.includes(member)) line.members.push(member);
    lines.set(railLineId, line);
  }
  const reachingOut = [...lines.values()].filter(({ members }) =>
    members.some((member) => !member.isInWards),
  );
  return { stations, all: [...inWards, ...stations], lines: reachingOut };
}

interface TransferEdge {
  readonly from: string;
  readonly to: string;
  readonly minutes: number;
}

function transfersOf({ stations, all }: Network): TransferEdge[] {
  return stations.flatMap((station) =>
    all.flatMap((other) => {
      if (other === station) return [];
      const metres = haversineMeters(station.lat, station.lon, other.lat, other.lon);
      if (metres > TRANSFER_WALK_RADIUS_M) return [];
      const [a, b, minutes] = [station.stationGroupId, other.stationGroupId, walkMinutes(metres)];
      const there = { from: a, to: b, minutes };
      // Two stations outside each find the other, so only a pair with one inside is turned round.
      return other.isInWards ? [there, { from: b, to: a, minutes }] : [there];
    }),
  );
}

const rideRow = (edge: NewRideEdge): RailEdgeRow => ({ ...edge, railLineName: null });
const transferRow = ({ from, to, minutes }: TransferEdge): RailEdgeRow => ({
  fromStationGroupId: from,
  toStationGroupId: to,
  railLineId: null,
  railLineName: null,
  edgeType: "transfer",
  peakTravelMinutes: minutes,
  offpeakTravelMinutes: minutes,
  peakWaitMinutes: 0,
  offpeakWaitMinutes: 0,
  confidence: "medium",
});

// The morning train time to each station outside from every one inside that reaches it.
function peakMinutes(
  network: Network,
  rows: readonly RailEdgeRow[],
  transferPenalty: number,
  inside: readonly NetworkStation[],
): Map<string, Record<string, number>> {
  const graph = buildGraph(rows, "peak", transferPenalty);
  return new Map(
    network.stations.map(({ stationGroupId }) => {
      const reached = reverseDijkstra(graph, [{ node: stationGroupId, walkMinutes: 0 }]);
      const minutes = inside.flatMap(({ stationGroupId: from }) => {
        const total = reached.get(from)?.totalMinutes;
        return total === undefined ? [] : [[from, Math.round(total * 10) / 10] as const];
      });
      return [stationGroupId, Object.fromEntries(minutes)];
    }),
  );
}

async function gtfsEdges(
  client: PoolClient,
  paths: readonly string[],
  stations: readonly WiderStation[],
): Promise<NewRideEdge[]> {
  const outside = new Set(stations.map((station) => station.stationGroupId));
  const edges: NewRideEdge[] = [];
  for (const gtfsPath of paths) {
    const plan = await planGtfsFeed(client, gtfsPath, stations);
    edges.push(
      ...plan.edges.filter(
        (e) => outside.has(e.fromStationGroupId) || outside.has(e.toStationGroupId),
      ),
    );
  }
  return edges;
}

export function estimatedEdges(
  network: Network,
  rail: WiderRail,
  timetabled: ReadonlySet<string>,
  pace?: Parameters<typeof lineEdges>[3],
): NewRideEdge[] {
  const byName = byStationName(network.all);
  return [
    ...network.lines
      .filter((line) => !timetabled.has(line.railLineId))
      .flatMap((line) => lineEdges(line, rail.chains[line.railLineId], byName, pace)),
    ...rail.services.flatMap((service) => serviceEdges(service, byName, pace)),
  ];
}

async function writeStations(
  client: PoolClient,
  stations: readonly WiderStation[],
  minutes: ReadonlyMap<string, Record<string, number>>,
  sourceDate: Date | null,
): Promise<void> {
  await inChunks(stations, INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO public.wider_stations
         (station_group_id, name_ja, name_en, point, peak_minutes, source, source_updated_at)
       SELECT s.id, s.ja, s.en, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326), s.minutes, $7, $8
       FROM unnest($1::text[], $2::text[], $3::text[], $4::float8[], $5::float8[], $6::jsonb[])
         AS s(id, ja, en, lon, lat, minutes)`,
      [
        chunk.map((s) => s.stationGroupId),
        chunk.map((s) => s.nameJa),
        chunk.map((s) => s.nameEn),
        chunk.map((s) => s.lon),
        chunk.map((s) => s.lat),
        chunk.map((s) => JSON.stringify(minutes.get(s.stationGroupId) ?? {})),
        SOURCE,
        sourceDate,
      ],
    );
  });
}

async function writeLines(client: PoolClient, network: Network, rail: WiderRail): Promise<void> {
  const rows = [
    ...network.lines.map((line) => [line.railLineId, line.operator, line.nameJa, null] as const),
    ...rail.services.flatMap(({ id, operator, nameJa, nameEn }) =>
      [id, homewardId(id)].map((lineId) => [lineId, operator, nameJa, nameEn] as const),
    ),
  ];
  await client.query(
    `INSERT INTO public.wider_lines (rail_line_id, operator, name_ja, name_en)
     SELECT l.* FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])
       AS l(id, operator, ja, en)
     WHERE NOT EXISTS (SELECT 1 FROM public.rail_lines known WHERE known.rail_line_id = l.id)`,
    [0, 1, 2, 3].map((column) => rows.map((row) => row[column])),
  );
}

async function writeEdges(
  client: PoolClient,
  rows: readonly RailEdgeRow[],
  timetabled: ReadonlySet<string>,
): Promise<void> {
  const byKey = new Map(
    rows.map((r) => [JSON.stringify([r.fromStationGroupId, r.toStationGroupId, r.railLineId]), r]),
  );
  await inChunks([...byKey.values()], INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO public.wider_rail_edges
         (from_station_group_id, to_station_group_id, rail_line_id, edge_type,
          peak_travel_minutes, offpeak_travel_minutes, peak_wait_minutes, offpeak_wait_minutes,
          confidence, source)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::float8[],
         $6::float8[], $7::float8[], $8::float8[], $9::text[], $10::text[])`,
      [
        chunk.map((r) => r.fromStationGroupId),
        chunk.map((r) => r.toStationGroupId),
        chunk.map((r) => r.railLineId),
        chunk.map((r) => r.edgeType),
        chunk.map((r) => r.peakTravelMinutes),
        chunk.map((r) => r.offpeakTravelMinutes),
        chunk.map((r) => r.peakWaitMinutes),
        chunk.map((r) => r.offpeakWaitMinutes),
        chunk.map((r) => r.confidence),
        chunk.map((r) => (r.railLineId !== null && timetabled.has(r.railLineId) ? "gtfs" : SOURCE)),
      ],
    );
  });
}

export async function readInputs(client: PoolClient, args: WiderRailArgs) {
  const inWards = (await fetchCandidateGroups(client)).map((station): NetworkStation => ({
    ...station,
    isInWards: true,
  }));
  if (inWards.length === 0) {
    throw new Error("import:wider-rail — station_groups is empty. Run import:mlit first.");
  }
  const [stationsText, railText, namesText] = await Promise.all([
    readFile(args.stationsPath, "utf8"),
    readFile(path.join(DATA_DIR, "wider-rail.json"), "utf8"),
    readFile(path.join(DATA_DIR, "wider-station-names.csv"), "utf8"),
  ]);
  const names = parseCsvRecords(namesText).map((row) => ({
    nameJa: row["name_ja"]!,
    nameEn: row["name_en"]!,
    lat: Number(row["lat"]),
    lon: Number(row["lon"]),
  }));
  const rail = parseWiderRail(railText);
  const features = parseFeatureCollection(stationsText, "N02 stations");
  const inReach = stationsInReach(features);
  const network = planNetwork(inReach, await onWardLand(client, inReach), inWards, names);
  const fromGtfs = await gtfsEdges(client, args.gtfsPaths, network.stations);
  return { inWards, rail, network, fromGtfs, past: pastTheEdge(names, network.stations) };
}

export async function runWiderRailImport(
  client: PoolClient,
  args: WiderRailArgs,
): Promise<ImportResult> {
  const { inWards, rail, network, fromGtfs, past } = await readInputs(client, args);
  if (network.stations.length < MIN_STATIONS) {
    throw new Error(
      `import:wider-rail — only ${String(network.stations.length)} stations outside the wards. ` +
        "The input must be the N02 stations of the whole country, before stage:mlit cuts them.",
    );
  }
  const timetabled = new Set(fromGtfs.map((edge) => edge.railLineId));
  const rows = [
    ...[...fromGtfs, ...estimatedEdges(network, rail, timetabled)].map(rideRow),
    ...transfersOf(network).map(transferRow),
  ];
  const minutes = peakMinutes(
    network,
    [...(await loadEdges(client)), ...rows],
    await loadTransferPenalty(client),
    inWards,
  );
  const unreached = network.stations.filter(
    ({ stationGroupId }) => Object.keys(minutes.get(stationGroupId)!).length === 0,
  );
  if (unreached.length > 0) {
    // Such as a line whose way in lies beyond the radius. Kept by name only, like those past it.
    console.warn(
      `import:wider-rail — no train reaches ${unreached.map((s) => s.nameJa).join(", ")}`,
    );
  }

  await client.query("TRUNCATE public.wider_stations, public.wider_lines, public.wider_rail_edges");
  await writeStations(client, [...network.stations, ...past], minutes, args.sourceDate ?? null);
  await writeLines(client, network, rail);
  await writeEdges(client, rows, timetabled);
  console.log(
    `import:wider-rail — stations=${String(network.stations.length - unreached.length)} edges=${String(rows.length)} ` +
      `(${String(fromGtfs.length)} from timetables)`,
  );
  return { rowsImported: network.stations.length + rows.length, sourceUpdatedAt: args.sourceDate };
}

export function parseArgs(argv: readonly string[]): WiderRailArgs {
  return {
    stationsPath:
      parseFlagValue(argv, "--stations") ?? path.join(DATA_DIR, "staged", "n02-stations.geojson"),
    gtfsPaths: parseFlagValues(argv, "--gtfs"),
    sourceDate: parseDateFlag(argv, "--source-date"),
  };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:wider-rail",
  commandExample: "pnpm import:wider-rail --gtfs data/raw/gtfs/TokyoMetro-Train-GTFS.zip",
  parseArgs,
  source: () => SOURCE,
  run: runWiderRailImport,
});
