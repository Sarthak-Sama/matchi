import { readFile } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { DATA_DIR } from "./data-catalog.js";
import { inChunks } from "./lib/chunks.js";
import { readIfExists } from "./lib/files.js";
import type { ImportResult } from "./lib/import-run.js";
import { parseDateFlag, parseFlagValues, runImportCliIfMain } from "./lib/cli.js";
import { computeFallbackEdges } from "./import-transit/fallback-topology.js";
import { buildGtfsPlan } from "./import-transit/gtfs-plan.js";
import type { GtfsPlan } from "./import-transit/gtfs-plan.js";
import { resolveGtfsSource } from "./import-transit/gtfs-source.js";
import {
  parseGtfsCalendar,
  parseGtfsCalendarDates,
  parseGtfsRoutes,
  parseGtfsStops,
  parseGtfsTrips,
  selectWeekdayServiceIds,
} from "./import-transit/gtfs-static.js";
import type { GtfsStop } from "./import-transit/gtfs-static.js";
import { streamRelevantStopTimes } from "./import-transit/gtfs-stop-times.js";
import type {
  CandidateStationGroup,
  ExistingGtfsRef,
  NewGtfsRef,
} from "./import-transit/stop-matching.js";
import type { RailLineCandidate } from "./import-transit/route-line-mapping.js";
import {
  FALLBACK_SOURCE,
  GTFS_SOURCE,
  replaceRideEdgesOfSource,
} from "./import-transit/ride-edges.js";
import type { NewRideEdge } from "./import-transit/ride-edges.js";
import { writeTransferEdges } from "./import-transit/transfer-edges.js";
import { validateGraph } from "./import-transit/validate-graph.js";

const MIN_RAIL_EDGES = 1;
const STATION_REF_INSERT_CHUNK = 500;

const MANUAL_GTFS_URL =
  "https://developer.odpt.org/ (Open Data Platform for Transportation in Tokyo — publishes GTFS " +
  "for Tokyo-area operators) or an individual operator's own open-data GTFS download. Save each " +
  "feed (directory of .txt files, or its .zip) and pass its path via --gtfs (repeat the flag for " +
  "several feeds).";

export interface ImportTransitArgs {
  readonly gtfsPaths: readonly string[];
  readonly sourceDate?: Date;
}

export async function fetchCandidateGroups(client: PoolClient): Promise<CandidateStationGroup[]> {
  const { rows } = await client.query<{
    station_group_id: string;
    name_ja: string;
    name_en: string;
    lon: number;
    lat: number;
  }>(
    `SELECT station_group_id, name_ja, name_en, ST_X(point) AS lon, ST_Y(point) AS lat FROM station_groups`,
  );
  return rows.map((r) => ({
    stationGroupId: r.station_group_id,
    nameJa: r.name_ja,
    nameEn: r.name_en,
    lon: r.lon,
    lat: r.lat,
  }));
}

function refPrefix(feed: string): string {
  return `${feed}:`;
}

async function fetchExistingGtfsRefs(client: PoolClient, feed: string): Promise<ExistingGtfsRef[]> {
  const { rows } = await client.query<{ source_id: string; station_group_id: string }>(
    `SELECT source_id, station_group_id FROM station_source_refs WHERE source = $1`,
    [GTFS_SOURCE],
  );
  const prefix = refPrefix(feed);
  return rows
    .filter((r) => r.source_id.startsWith(prefix))
    .map((r) => ({
      sourceId: r.source_id.slice(prefix.length),
      stationGroupId: r.station_group_id,
    }));
}

function feedName(gtfsPath: string): string {
  return path.basename(gtfsPath).replace(/\.zip$/i, "");
}

async function loadRouteOverrides(feed: string): Promise<Record<string, string>> {
  const raw = await readFile(path.join(DATA_DIR, "gtfs-route-lines.json"), "utf8");
  const all = JSON.parse(raw) as Record<string, string>;
  const prefix = refPrefix(feed);
  return Object.fromEntries(
    Object.entries(all)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, railLineId]) => [key.slice(prefix.length), railLineId]),
  );
}

async function fetchRailLineCandidates(client: PoolClient): Promise<RailLineCandidate[]> {
  const { rows } = await client.query<{
    rail_line_id: string;
    name_ja: string;
    name_en: string | null;
  }>(`SELECT rail_line_id, name_ja, name_en FROM rail_lines`);
  return rows.map((r) => ({ railLineId: r.rail_line_id, nameJa: r.name_ja, nameEn: r.name_en }));
}

export interface TransitImportResult extends ImportResult {
  readonly rideEdgesWritten: number;
  readonly transferEdgesWritten: number;
  readonly newStationRefsWritten: number;
  readonly warnings: readonly string[];
}

interface FeedPlan {
  readonly edges: readonly NewRideEdge[];
  readonly newRefs: readonly NewGtfsRef[];
  readonly warnings: readonly string[];
}

const MAX_UNMATCHED_SHARE = 0.2;

async function readWeekdayGtfsFeed(dir: string) {
  const [stopsText, routesText, tripsText, calendarText, calendarDatesText] = await Promise.all([
    readFile(path.join(dir, "stops.txt"), "utf8"),
    readFile(path.join(dir, "routes.txt"), "utf8"),
    readFile(path.join(dir, "trips.txt"), "utf8"),
    readIfExists(path.join(dir, "calendar.txt")),
    readIfExists(path.join(dir, "calendar_dates.txt")),
  ]);

  const stops = parseGtfsStops(stopsText);
  const routes = parseGtfsRoutes(routesText);
  const trips = parseGtfsTrips(tripsText);
  const calendars = calendarText ? parseGtfsCalendar(calendarText) : [];
  const calendarDates = calendarDatesText ? parseGtfsCalendarDates(calendarDatesText) : [];

  const weekdayServiceIds = selectWeekdayServiceIds(calendars, calendarDates);
  const weekdayTrips = trips.filter((trip) => weekdayServiceIds.has(trip.serviceId));
  return { stops, routes, weekdayTrips };
}

interface UnmatchedStops {
  readonly inCoverage: readonly string[];
  readonly outOfCoverage: readonly string[];
}

function splitUnmatchedByCoverage(
  unmatchedRefKeys: readonly string[],
  stops: readonly GtfsStop[],
  candidateGroups: readonly CandidateStationGroup[],
): UnmatchedStops {
  const lats = candidateGroups.map((g) => g.lat);
  const lons = candidateGroups.map((g) => g.lon);
  const [minLat, maxLat] = [Math.min(...lats), Math.max(...lats)];
  const [minLon, maxLon] = [Math.min(...lons), Math.max(...lons)];
  const stopByRefKey = new Map(stops.map((s) => [s.stopId, s]));
  const isInCoverage = (refKey: string): boolean => {
    const stop = stopByRefKey.get(refKey);
    return (
      stop === undefined ||
      (stop.lat >= minLat && stop.lat <= maxLat && stop.lon >= minLon && stop.lon <= maxLon)
    );
  };
  return {
    inCoverage: unmatchedRefKeys.filter(isInCoverage),
    outOfCoverage: unmatchedRefKeys.filter((refKey) => !isInCoverage(refKey)),
  };
}

function assertUnmatchedShareWithinLimit(
  feed: string,
  totalRefKeys: number,
  unmatched: UnmatchedStops,
): void {
  const inCoverageTotal = totalRefKeys - unmatched.outOfCoverage.length;
  const unmatchedShare = inCoverageTotal > 0 ? unmatched.inCoverage.length / inCoverageTotal : 0;
  if (unmatchedShare > MAX_UNMATCHED_SHARE) {
    throw new Error(
      `import:transit — ${String(unmatched.inCoverage.length)} of ${String(inCoverageTotal)} ` +
        `in-coverage GTFS stations in feed "${feed}" (${(unmatchedShare * 100).toFixed(1)}%) could not be ` +
        `matched to an existing station_group, above the 20% limit: ${unmatched.inCoverage.join(", ")}`,
    );
  }
}

function feedWarnings(feed: string, plan: GtfsPlan, unmatched: UnmatchedStops): string[] {
  const warnings = plan.warnings.map((warning) => `[${feed}] ${warning}`);
  if (plan.unmatchedRefKeys.length > 0) {
    warnings.push(
      `[${feed}] ${String(plan.unmatchedRefKeys.length)} GTFS station(s) could not be matched ` +
        `to an existing station_group and were skipped (${String(unmatched.outOfCoverage.length)} outside ` +
        `the station_groups' bounding box): ${plan.unmatchedRefKeys.join(", ")}`,
    );
  }
  return warnings;
}

// wider: stations outside the wards to match as well (import:wider-rail).
export async function planGtfsFeed(
  client: PoolClient,
  gtfsPath: string,
  wider: readonly CandidateStationGroup[] = [],
): Promise<FeedPlan> {
  const feed = feedName(gtfsPath);
  const resolved = await resolveGtfsSource(gtfsPath);
  try {
    const { stops, routes, weekdayTrips } = await readWeekdayGtfsFeed(resolved.dir);
    const stopTimesByTrip = await streamRelevantStopTimes(
      path.join(resolved.dir, "stop_times.txt"),
      new Set(weekdayTrips.map((trip) => trip.tripId)),
    );

    const [inWards, existingRefs, railLines] = await Promise.all([
      fetchCandidateGroups(client),
      fetchExistingGtfsRefs(client, feed),
      fetchRailLineCandidates(client),
    ]);

    const candidateGroups = [...inWards, ...wider];
    const plan = buildGtfsPlan({
      stops,
      routes,
      trips: weekdayTrips,
      stopTimesByTrip,
      existingRefs,
      candidateGroups,
      railLines,
      routeOverrides: await loadRouteOverrides(feed),
    });

    const unmatched = splitUnmatchedByCoverage(plan.unmatchedRefKeys, stops, candidateGroups);
    assertUnmatchedShareWithinLimit(feed, plan.totalRefKeys, unmatched);

    const prefix = refPrefix(feed);
    const newRefs = plan.newRefs.map((ref) => ({ ...ref, sourceId: `${prefix}${ref.sourceId}` }));
    return { edges: plan.edges, newRefs, warnings: feedWarnings(feed, plan, unmatched) };
  } finally {
    await resolved.cleanup();
  }
}

interface ModeResult {
  readonly edgesWritten: number;
  readonly newRefsWritten: number;
  readonly warnings: string[];
}

async function writeStationRefs(client: PoolClient, newRefs: readonly NewGtfsRef[]): Promise<void> {
  const stationBySourceId = new Map(newRefs.map((ref) => [ref.sourceId, ref.stationGroupId]));
  await inChunks([...stationBySourceId], STATION_REF_INSERT_CHUNK, async (chunk) => {
    await client.query(
      `INSERT INTO station_source_refs (station_group_id, source, source_id)
       SELECT r.station_group_id, $3::text, r.source_id
       FROM unnest($1::text[], $2::text[]) AS r(source_id, station_group_id)
       ON CONFLICT (source, source_id) DO UPDATE SET station_group_id = EXCLUDED.station_group_id`,
      [
        chunk.map(([sourceId]) => sourceId),
        chunk.map(([, stationGroupId]) => stationGroupId),
        GTFS_SOURCE,
      ],
    );
  });
}

async function runGtfsMode(
  client: PoolClient,
  gtfsPaths: readonly string[],
  sourceUpdatedAt: Date | null,
): Promise<ModeResult> {
  const edges: NewRideEdge[] = [];
  const newRefs: NewGtfsRef[] = [];
  const warnings: string[] = [];
  for (const gtfsPath of gtfsPaths) {
    const plan = await planGtfsFeed(client, gtfsPath);
    edges.push(...plan.edges);
    newRefs.push(...plan.newRefs);
    warnings.push(...plan.warnings);
  }

  await writeStationRefs(client, newRefs);
  const edgesWritten = await replaceRideEdgesOfSource(client, GTFS_SOURCE, sourceUpdatedAt, edges);
  return { edgesWritten, newRefsWritten: newRefs.length, warnings };
}

async function runFallbackMode(
  client: PoolClient,
  sourceUpdatedAt: Date | null,
): Promise<ModeResult> {
  const { edges, warnings } = await computeFallbackEdges(client);
  const edgesWritten = await replaceRideEdgesOfSource(
    client,
    FALLBACK_SOURCE,
    sourceUpdatedAt,
    edges,
  );
  return { edgesWritten, newRefsWritten: 0, warnings: [...warnings] };
}

function sourceFor(args: ImportTransitArgs): string {
  return args.gtfsPaths.length > 0 ? GTFS_SOURCE : FALLBACK_SOURCE;
}

function zeroEdgesError(source: string): Error {
  let causeAndRemedy: string;
  if (source === GTFS_SOURCE) {
    causeAndRemedy =
      "every GTFS route was unmapped to an existing rail_lines row, or every adjacent-stop " +
      "pair involved an unmatched stop (see the warnings above for which). Remedy: run " +
      "import:mlit first so rail_lines/station_groups exist for these feeds' routes/stops to " +
      "resolve against, or check that route_id/route_short_name/route_long_name align with " +
      "rail_lines.name_ja/name_en.";
  } else {
    causeAndRemedy =
      "every candidate rail_lines row was skipped (see the warnings above — most likely every " +
      "line has geom IS NULL, or no station_groups fall within STATION_MERGE_RADIUS_M of any " +
      "line's geometry). Remedy: run import:mlit first to populate rail_lines.geom, or use " +
      "--gtfs instead of --from-topology.";
  }
  return new Error(
    `import:transit — this run (source='${source}') produced 0 ride edges. Aborting rather than ` +
      `report success while silently deleting this source's prior edges and contributing ` +
      `nothing. Likely cause: ${causeAndRemedy}`,
  );
}

export async function runTransitImport(
  client: PoolClient,
  args: ImportTransitArgs,
): Promise<TransitImportResult> {
  const sourceUpdatedAt = args.sourceDate ?? null;
  const source = sourceFor(args);

  const primary =
    source === GTFS_SOURCE
      ? await runGtfsMode(client, args.gtfsPaths, sourceUpdatedAt)
      : await runFallbackMode(client, sourceUpdatedAt);
  const warnings = [...primary.warnings];

  let fallbackEdgesWritten = 0;
  if (source === GTFS_SOURCE && primary.edgesWritten > 0) {
    const fallback = await runFallbackMode(client, sourceUpdatedAt);
    fallbackEdgesWritten = fallback.edgesWritten;
    warnings.push(...fallback.warnings);
  }

  for (const warning of warnings) {
    console.warn(`import:transit — ${warning}`);
  }

  if (primary.edgesWritten === 0) throw zeroEdgesError(source);

  const transferEdgesWritten = await writeTransferEdges(client, source, sourceUpdatedAt);

  const graphSummary = await validateGraph(client, { minEdges: MIN_RAIL_EDGES });

  console.log(
    `import:transit — mode=${source} ride_edges=${String(primary.edgesWritten)} ` +
      `fallback_ride_edges=${String(fallbackEdgesWritten)} ` +
      `transfer_edges=${String(transferEdgesWritten)} new_station_refs=${String(primary.newRefsWritten)} ` +
      `total_graph_edges=${String(graphSummary.totalEdges)} orphan_station_groups=${String(graphSummary.orphanStationGroupIds.length)}/${String(graphSummary.totalStationGroups)}`,
  );

  return {
    rowsImported:
      primary.edgesWritten + fallbackEdgesWritten + transferEdgesWritten + primary.newRefsWritten,
    sourceUpdatedAt: sourceUpdatedAt ?? undefined,
    rideEdgesWritten: primary.edgesWritten + fallbackEdgesWritten,
    transferEdgesWritten,
    newStationRefsWritten: primary.newRefsWritten,
    warnings,
  };
}

export function parseArgs(argv: readonly string[]): ImportTransitArgs {
  const gtfsPaths = parseFlagValues(argv, "--gtfs");
  const fromTopology = argv.includes("--from-topology");

  if (gtfsPaths.length > 0 && fromTopology) {
    throw new Error(
      "import:transit — pass either --gtfs <dir-or-zip> or --from-topology, not both.",
    );
  }
  if (gtfsPaths.length === 0 && !fromTopology) {
    throw new Error(
      `import:transit — no input given. Pass --gtfs <dir-or-zip> (repeat it for several feeds, ` +
        `e.g. --gtfs metro.zip --gtfs toei.zip) to import real GTFS feeds ` +
        `(manual source: ${MANUAL_GTFS_URL}), or --from-topology to derive coarse edges from ` +
        `rail_lines geometry instead.`,
    );
  }
  const names = gtfsPaths.map(feedName);
  if (new Set(names).size !== names.length) {
    throw new Error(
      `import:transit — --gtfs feeds must have distinct file or directory names (got ` +
        `${names.join(", ")}); station references are stored per feed name.`,
    );
  }

  return { gtfsPaths, sourceDate: parseDateFlag(argv, "--source-date") };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:transit",
  commandExample: "pnpm import:transit --from-topology",
  parseArgs,
  source: sourceFor,
  run: runTransitImport,
});
