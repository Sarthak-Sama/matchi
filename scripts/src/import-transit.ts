import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Confidence } from "@tokyo/shared";
import type { PoolClient } from "pg";

import type { ImportResult } from "./lib/import-run.js";
import { parseFlagValue, runImportCliIfMain } from "./lib/cli.js";
import { computeFallbackEdges } from "./import-transit/fallback-topology.js";
import { buildGtfsPlan } from "./import-transit/gtfs-plan.js";
import { resolveGtfsSource } from "./import-transit/gtfs-source.js";
import {
  parseGtfsCalendar,
  parseGtfsCalendarDates,
  parseGtfsRoutes,
  parseGtfsStops,
  parseGtfsTrips,
  selectWeekdayServiceIds,
} from "./import-transit/gtfs-static.js";
import { streamRelevantStopTimes } from "./import-transit/gtfs-stop-times.js";
import type {
  CandidateStationGroup,
  ExistingGtfsRef,
  NewGtfsRef,
} from "./import-transit/stop-matching.js";
import type { RailLineCandidate } from "./import-transit/route-line-mapping.js";
import { writeTransferEdges } from "./import-transit/transfer-edges.js";
import { validateGraph } from "./import-transit/validate-graph.js";

const GTFS_SOURCE = "gtfs";
const FALLBACK_SOURCE = "mlit-topology";

const MIN_RAIL_EDGES = 1;

const MANUAL_GTFS_URL =
  "https://developer.odpt.org/ (Open Data Platform for Transportation in Tokyo — publishes GTFS " +
  "for Tokyo-area operators) or an individual operator's own open-data GTFS download. Save each " +
  "feed (directory of .txt files, or its .zip) and pass its path via --gtfs (repeat the flag for " +
  "several feeds).";

export interface ImportTransitArgs {
  /** One path per feed; every feed's edges are written in the same run. */
  readonly gtfsPaths: readonly string[];
  readonly fromTopology: boolean;
  readonly sourceDate?: Date;
}

interface RideEdgeInput {
  readonly fromStationGroupId: string;
  readonly toStationGroupId: string;
  readonly railLineId: string;
  readonly edgeType: "ride";
  readonly peakTravelMinutes: number;
  readonly offpeakTravelMinutes: number;
  readonly peakWaitMinutes: number;
  readonly offpeakWaitMinutes: number;
  readonly confidence: Confidence;
}

async function writeRideEdges(
  client: PoolClient,
  source: string,
  sourceUpdatedAt: Date | null,
  edges: readonly RideEdgeInput[],
): Promise<number> {
  for (const e of edges) {
    await client.query(
      `INSERT INTO rail_edges
         (from_station_group_id, to_station_group_id, rail_line_id, edge_type,
          peak_travel_minutes, offpeak_travel_minutes, peak_wait_minutes, offpeak_wait_minutes,
          confidence, source, source_updated_at)
       VALUES ($1, $2, $3, 'ride', $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (from_station_group_id, to_station_group_id, rail_line_id, edge_type)
       DO UPDATE SET
         peak_travel_minutes = EXCLUDED.peak_travel_minutes,
         offpeak_travel_minutes = EXCLUDED.offpeak_travel_minutes,
         peak_wait_minutes = EXCLUDED.peak_wait_minutes,
         offpeak_wait_minutes = EXCLUDED.offpeak_wait_minutes,
         confidence = EXCLUDED.confidence,
         source = EXCLUDED.source,
         source_updated_at = EXCLUDED.source_updated_at,
         imported_at = now()`,
      [
        e.fromStationGroupId,
        e.toStationGroupId,
        e.railLineId,
        e.peakTravelMinutes,
        e.offpeakTravelMinutes,
        e.peakWaitMinutes,
        e.offpeakWaitMinutes,
        e.confidence,
        source,
        sourceUpdatedAt,
      ],
    );
  }

  const fromIds = edges.map((e) => e.fromStationGroupId);
  const toIds = edges.map((e) => e.toStationGroupId);
  const lineIds = edges.map((e) => e.railLineId);

  await client.query(
    `DELETE FROM rail_edges
     WHERE edge_type = 'ride'
       AND source = $4
       AND NOT EXISTS (
         SELECT 1 FROM unnest($1::text[], $2::text[], $3::text[]) AS seen(from_id, to_id, line_id)
         WHERE seen.from_id = rail_edges.from_station_group_id
           AND seen.to_id = rail_edges.to_station_group_id
           AND seen.line_id = rail_edges.rail_line_id
       )`,
    [fromIds, toIds, lineIds, source],
  );

  return edges.length;
}

async function fetchCandidateGroups(client: PoolClient): Promise<CandidateStationGroup[]> {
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

// Stop ids are only unique within a feed, so a stored ref is "<feed>:<stop id>".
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

async function fetchRailLineCandidates(client: PoolClient): Promise<RailLineCandidate[]> {
  const { rows } = await client.query<{
    rail_line_id: string;
    name_ja: string;
    name_en: string | null;
  }>(`SELECT rail_line_id, name_ja, name_en FROM rail_lines`);
  return rows.map((r) => ({ railLineId: r.rail_line_id, nameJa: r.name_ja, nameEn: r.name_en }));
}

async function readOptionalFile(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return "";
    throw err;
  }
}

export interface TransitImportResult extends ImportResult {
  readonly rideEdgesWritten: number;
  readonly transferEdgesWritten: number;
  readonly newStationRefsWritten: number;
  readonly warnings: readonly string[];
}

interface FeedPlan {
  readonly edges: readonly RideEdgeInput[];
  readonly newRefs: readonly NewGtfsRef[];
  readonly warnings: readonly string[];
}

/** Reads and plans one feed against the database; writes nothing. Ids never leave this feed's plan. */
async function planGtfsFeed(client: PoolClient, gtfsPath: string): Promise<FeedPlan> {
  const feed = feedName(gtfsPath);
  const resolved = await resolveGtfsSource(gtfsPath);
  try {
    const [stopsText, routesText, tripsText, calendarText, calendarDatesText] = await Promise.all([
      readFile(path.join(resolved.dir, "stops.txt"), "utf8"),
      readFile(path.join(resolved.dir, "routes.txt"), "utf8"),
      readFile(path.join(resolved.dir, "trips.txt"), "utf8"),
      readOptionalFile(path.join(resolved.dir, "calendar.txt")),
      readOptionalFile(path.join(resolved.dir, "calendar_dates.txt")),
    ]);

    const stops = parseGtfsStops(stopsText);
    const routes = parseGtfsRoutes(routesText);
    const allTrips = parseGtfsTrips(tripsText);
    const calendars = calendarText ? parseGtfsCalendar(calendarText) : [];
    const calendarDates = calendarDatesText ? parseGtfsCalendarDates(calendarDatesText) : [];

    const weekdayServiceIds = selectWeekdayServiceIds(calendars, calendarDates);
    const trips = allTrips.filter((t) => weekdayServiceIds.has(t.serviceId));

    const relevantTripIds = new Set(trips.map((t) => t.tripId));
    const stopTimesByTrip = await streamRelevantStopTimes(
      path.join(resolved.dir, "stop_times.txt"),
      relevantTripIds,
    );

    const [candidateGroups, existingRefs, railLines] = await Promise.all([
      fetchCandidateGroups(client),
      fetchExistingGtfsRefs(client, feed),
      fetchRailLineCandidates(client),
    ]);

    const plan = buildGtfsPlan({
      stops,
      routes,
      trips,
      stopTimesByTrip,
      existingRefs,
      candidateGroups,
      railLines,
    });

    const unmatchedShare =
      plan.totalRefKeys > 0 ? plan.unmatchedRefKeys.length / plan.totalRefKeys : 0;
    if (unmatchedShare > 0.2) {
      throw new Error(
        `import:transit — ${String(plan.unmatchedRefKeys.length)} of ${String(plan.totalRefKeys)} ` +
          `GTFS stations in feed "${feed}" (${(unmatchedShare * 100).toFixed(1)}%) could not be ` +
          `matched to an existing station_group, above the 20% limit: ${plan.unmatchedRefKeys.join(", ")}`,
      );
    }

    const warnings = plan.warnings.map((w) => `[${feed}] ${w}`);
    if (plan.unmatchedRefKeys.length > 0) {
      warnings.push(
        `[${feed}] ${String(plan.unmatchedRefKeys.length)} GTFS station(s) could not be matched ` +
          `to an existing station_group and were skipped: ${plan.unmatchedRefKeys.join(", ")}`,
      );
    }

    const prefix = refPrefix(feed);
    const newRefs = plan.newRefs.map((r) => ({ ...r, sourceId: `${prefix}${r.sourceId}` }));
    return { edges: plan.edges, newRefs, warnings };
  } finally {
    await resolved.cleanup();
  }
}

/**
 * Plans every feed, then writes all their ride edges with one delete: writeRideEdges removes this
 * source's edges that the run did not write, so a second call would delete the first feed's edges.
 */
async function runGtfsMode(
  client: PoolClient,
  gtfsPaths: readonly string[],
  sourceUpdatedAt: Date | null,
): Promise<{ rideEdgesWritten: number; newStationRefsWritten: number; warnings: string[] }> {
  const edges: RideEdgeInput[] = [];
  const newRefs: NewGtfsRef[] = [];
  const warnings: string[] = [];
  for (const gtfsPath of gtfsPaths) {
    const plan = await planGtfsFeed(client, gtfsPath);
    edges.push(...plan.edges);
    newRefs.push(...plan.newRefs);
    warnings.push(...plan.warnings);
  }

  for (const ref of newRefs) {
    await client.query(
      `INSERT INTO station_source_refs (station_group_id, source, source_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (source, source_id) DO UPDATE SET station_group_id = EXCLUDED.station_group_id`,
      [ref.stationGroupId, GTFS_SOURCE, ref.sourceId],
    );
  }

  const rideEdgesWritten = await writeRideEdges(client, GTFS_SOURCE, sourceUpdatedAt, edges);
  return { rideEdgesWritten, newStationRefsWritten: newRefs.length, warnings };
}

async function runFallbackMode(
  client: PoolClient,
  sourceUpdatedAt: Date | null,
): Promise<{ rideEdgesWritten: number; warnings: string[] }> {
  const { edges, warnings } = await computeFallbackEdges(client);
  const rideEdgesWritten = await writeRideEdges(client, FALLBACK_SOURCE, sourceUpdatedAt, edges);
  return { rideEdgesWritten, warnings: [...warnings] };
}

export async function runTransitImport(
  client: PoolClient,
  args: ImportTransitArgs,
): Promise<TransitImportResult> {
  const sourceUpdatedAt = args.sourceDate ?? null;

  let rideEdgesWritten: number;
  let fallbackEdgesWritten = 0;
  let newStationRefsWritten = 0;
  let warnings: string[];
  const source = args.gtfsPaths.length > 0 ? GTFS_SOURCE : FALLBACK_SOURCE;

  if (args.gtfsPaths.length > 0) {
    const result = await runGtfsMode(client, args.gtfsPaths, sourceUpdatedAt);
    rideEdgesWritten = result.rideEdgesWritten;
    newStationRefsWritten = result.newStationRefsWritten;
    warnings = result.warnings;
    if (rideEdgesWritten > 0) {
      // Rail lines no feed covers (JR, private lines) keep their topology edges.
      const fallback = await runFallbackMode(client, sourceUpdatedAt);
      fallbackEdgesWritten = fallback.rideEdgesWritten;
      warnings.push(...fallback.warnings);
    }
  } else {
    const result = await runFallbackMode(client, sourceUpdatedAt);
    rideEdgesWritten = result.rideEdgesWritten;
    warnings = result.warnings;
  }

  for (const warning of warnings) {
    console.warn(`import:transit — ${warning}`);
  }

  if (rideEdgesWritten === 0) {
    const causeAndRemedy =
      source === GTFS_SOURCE
        ? "every GTFS route was unmapped to an existing rail_lines row, or every adjacent-stop " +
          "pair involved an unmatched stop (see the warnings above for which). Remedy: run " +
          "import:mlit first so rail_lines/station_groups exist for these feeds' routes/stops to " +
          "resolve against, or check that route_id/route_short_name/route_long_name align with " +
          "rail_lines.name_ja/name_en."
        : "every candidate rail_lines row was skipped (see the warnings above — most likely every " +
          "line has geom IS NULL, or no station_groups fall within STATION_MERGE_RADIUS_M of any " +
          "line's geometry). Remedy: run import:mlit first to populate rail_lines.geom, or use " +
          "--gtfs instead of --from-topology.";
    throw new Error(
      `import:transit — this run (source='${source}') produced 0 ride edges. Aborting rather than ` +
        `report success while silently deleting this source's prior edges and contributing ` +
        `nothing. Likely cause: ${causeAndRemedy}`,
    );
  }

  const transferEdgesWritten = await writeTransferEdges(client, source, sourceUpdatedAt);

  const graphSummary = await validateGraph(client, { minEdges: MIN_RAIL_EDGES });

  console.log(
    `import:transit — mode=${source} ride_edges=${String(rideEdgesWritten)} ` +
      `fallback_ride_edges=${String(fallbackEdgesWritten)} ` +
      `transfer_edges=${String(transferEdgesWritten)} new_station_refs=${String(newStationRefsWritten)} ` +
      `total_graph_edges=${String(graphSummary.totalEdges)} orphan_station_groups=${String(graphSummary.orphanStationGroupIds.length)}/${String(graphSummary.totalStationGroups)}`,
  );

  return {
    rowsImported:
      rideEdgesWritten + fallbackEdgesWritten + transferEdgesWritten + newStationRefsWritten,
    sourceUpdatedAt: sourceUpdatedAt ?? undefined,
    rideEdgesWritten: rideEdgesWritten + fallbackEdgesWritten,
    transferEdgesWritten,
    newStationRefsWritten,
    warnings,
  };
}

function parseFlagValues(argv: readonly string[], flag: string): string[] {
  const values: string[] = [];
  argv.forEach((arg, index) => {
    if (arg !== flag) return;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    values.push(value);
  });
  return values;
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

  const sourceDateRaw = parseFlagValue(argv, "--source-date");
  let sourceDate: Date | undefined;
  if (sourceDateRaw !== undefined) {
    const parsed = new Date(sourceDateRaw);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`--source-date "${sourceDateRaw}" is not a valid date`);
    }
    sourceDate = parsed;
  }

  return { gtfsPaths, fromTopology, sourceDate };
}

runImportCliIfMain(import.meta.url, {
  commandName: "import:transit",
  commandExample: "pnpm import:transit --from-topology",
  parseArgs,
  source: (args) => (args.gtfsPaths.length > 0 ? GTFS_SOURCE : FALLBACK_SOURCE),
  run: runTransitImport,
});
