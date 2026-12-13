import { OFFPEAK_WAIT_MINUTES, PEAK_WAIT_MINUTES } from "@tokyo/shared";

import type { GtfsRoute, GtfsTrip } from "./gtfs-static.js";
import type { GtfsStop } from "./gtfs-static.js";
import type { StopTimeRow } from "./gtfs-stop-times.js";
import type { NewRideEdge } from "./ride-edges.js";
import type { RailLineCandidate } from "./route-line-mapping.js";
import { mapRoutesToLines } from "./route-line-mapping.js";
import type { CandidateStationGroup, ExistingGtfsRef, NewGtfsRef } from "./stop-matching.js";
import { matchStops } from "./stop-matching.js";
import { computeAdjacentPairStats, computeHeadways, directionKey } from "./travel-stats.js";
import type { AdjacentPairStat, HeadwayStat } from "./travel-stats.js";

export interface GtfsPlanInput {
  readonly stops: readonly GtfsStop[];
  readonly routes: readonly GtfsRoute[];
  readonly trips: readonly GtfsTrip[];
  readonly stopTimesByTrip: ReadonlyMap<string, readonly StopTimeRow[]>;
  readonly existingRefs: readonly ExistingGtfsRef[];
  readonly candidateGroups: readonly CandidateStationGroup[];
  readonly railLines: readonly RailLineCandidate[];
  readonly routeOverrides: Readonly<Record<string, string>>;
}

export interface GtfsPlan {
  readonly edges: readonly NewRideEdge[];
  readonly newRefs: readonly NewGtfsRef[];
  readonly warnings: readonly string[];
  readonly unmatchedRefKeys: readonly string[];
  readonly totalRefKeys: number;
  readonly unmappedRouteIds: readonly string[];
}

interface VariantEdge extends NewRideEdge {
  readonly peakSampleCount: number;
  readonly offpeakSampleCount: number;
}

function pooledMean(a: number, aCount: number, b: number, bCount: number): number {
  const count = aCount + bCount;
  return count === 0 ? a : (a * aCount + b * bCount) / count;
}

function mergeVariantPair(previous: VariantEdge, edge: VariantEdge): VariantEdge {
  return {
    ...edge,
    peakTravelMinutes: pooledMean(
      previous.peakTravelMinutes,
      previous.peakSampleCount,
      edge.peakTravelMinutes,
      edge.peakSampleCount,
    ),
    offpeakTravelMinutes: pooledMean(
      previous.offpeakTravelMinutes,
      previous.offpeakSampleCount,
      edge.offpeakTravelMinutes,
      edge.offpeakSampleCount,
    ),
    peakWaitMinutes: Math.min(previous.peakWaitMinutes, edge.peakWaitMinutes),
    offpeakWaitMinutes: Math.min(previous.offpeakWaitMinutes, edge.offpeakWaitMinutes),
    peakSampleCount: previous.peakSampleCount + edge.peakSampleCount,
    offpeakSampleCount: previous.offpeakSampleCount + edge.offpeakSampleCount,
  };
}

function mergeVariantsOfSamePair(variants: readonly VariantEdge[]): VariantEdge[] {
  const byKey = new Map<string, VariantEdge>();
  for (const edge of variants) {
    const key = `${edge.fromStationGroupId}\u0000${edge.toStationGroupId}\u0000${edge.railLineId}`;
    const previous = byKey.get(key);
    byKey.set(key, previous === undefined ? edge : mergeVariantPair(previous, edge));
  }
  return [...byKey.values()];
}

const MIN_PEAK_TRAINS_OF_REGULAR_SERVICE = 5;

function withoutOccasionalExpresses(edges: readonly VariantEdge[]): VariantEdge[] {
  const isRegular = (e: VariantEdge): boolean =>
    e.peakSampleCount >= MIN_PEAK_TRAINS_OF_REGULAR_SERVICE;
  const stopKey = (line: string, station: string): string => `${line}\u0000${station}`;
  const regularStops = new Set(
    edges
      .filter(isRegular)
      .flatMap((e) => [
        stopKey(e.railLineId, e.fromStationGroupId),
        stopKey(e.railLineId, e.toStationGroupId),
      ]),
  );
  return edges.filter(
    (e) =>
      isRegular(e) ||
      !regularStops.has(stopKey(e.railLineId, e.fromStationGroupId)) ||
      !regularStops.has(stopKey(e.railLineId, e.toStationGroupId)),
  );
}

interface PeriodMinutes {
  readonly peak: number;
  readonly offpeak: number;
}

function resolveTravelMinutes(pair: AdjacentPairStat, warnings: string[]): PeriodMinutes | null {
  const { peakMinutes, offpeakMinutes } = pair;
  if (peakMinutes === undefined && offpeakMinutes !== undefined) {
    warnings.push(
      `route ${pair.routeId} ${pair.fromStopId}->${pair.toStopId}: no peak-window samples; ` +
        `using the off-peak mean (${String(offpeakMinutes)} min) for both periods.`,
    );
    return { peak: offpeakMinutes, offpeak: offpeakMinutes };
  }
  if (offpeakMinutes === undefined && peakMinutes !== undefined) {
    warnings.push(
      `route ${pair.routeId} ${pair.fromStopId}->${pair.toStopId}: no off-peak samples; ` +
        `using the peak mean (${String(peakMinutes)} min) for both periods.`,
    );
    return { peak: peakMinutes, offpeak: peakMinutes };
  }
  if (peakMinutes === undefined || offpeakMinutes === undefined) return null;
  return { peak: peakMinutes, offpeak: offpeakMinutes };
}

function resolveWaitMinutes(
  pair: AdjacentPairStat,
  headwayByKey: ReadonlyMap<string, HeadwayStat>,
  warnedMissingHeadway: Set<string>,
  warnings: string[],
): PeriodMinutes {
  const directionStartKey = directionKey(pair.routeId, pair.firstStopId);
  const headway = headwayByKey.get(directionStartKey);
  const peak = headway?.peakWaitMinutes;
  const offpeak = headway?.offpeakWaitMinutes;
  if (
    (peak === undefined || offpeak === undefined) &&
    !warnedMissingHeadway.has(directionStartKey)
  ) {
    warnedMissingHeadway.add(directionStartKey);
    warnings.push(
      `route ${pair.routeId} direction starting at stop ${pair.firstStopId}: not enough ` +
        `departures to compute a headway for one or both periods; falling back to the global ` +
        `PEAK_WAIT_MINUTES/OFFPEAK_WAIT_MINUTES constants for that period.`,
    );
  }
  return { peak: peak ?? PEAK_WAIT_MINUTES, offpeak: offpeak ?? OFFPEAK_WAIT_MINUTES };
}

function skippedEdgeWarnings(unmatchedStopEdges: number, selfLoopEdges: number): string[] {
  const warnings: string[] = [];
  if (unmatchedStopEdges > 0) {
    warnings.push(
      `${String(unmatchedStopEdges)} adjacent-stop-pair edge(s) skipped because one or ` +
        `both stops did not match a station_group.`,
    );
  }
  if (selfLoopEdges > 0) {
    warnings.push(
      `${String(selfLoopEdges)} adjacent-stop-pair edge(s) skipped because both stops ` +
        `matched the same station_group (e.g. two platforms of one merged station).`,
    );
  }
  return warnings;
}

export function buildGtfsPlan(input: GtfsPlanInput): GtfsPlan {
  const { stops, routes, trips, stopTimesByTrip, existingRefs, candidateGroups, railLines } = input;

  const matchResult = matchStops(stops, existingRefs, candidateGroups);
  const routeMapping = mapRoutesToLines(routes, railLines, input.routeOverrides);
  const pairStats = computeAdjacentPairStats(trips, stopTimesByTrip);
  const headwayStats = computeHeadways(trips, stopTimesByTrip);
  const headwayByKey = new Map(
    headwayStats.map((h) => [directionKey(h.routeId, h.firstStopId), h]),
  );

  const warnings: string[] = [];
  const warnedMissingHeadway = new Set<string>();

  if (routeMapping.unmapped.length > 0) {
    warnings.push(
      `${String(routeMapping.unmapped.length)} GTFS route(s) could not be mapped to an existing ` +
        `rail_lines row and were skipped entirely (no ride edges written for them): ` +
        `${routeMapping.unmapped.join(", ")}`,
    );
  }

  const edges: VariantEdge[] = [];
  let skippedUnmatchedStopEdges = 0;
  let skippedSelfLoopEdges = 0;

  for (const pair of pairStats) {
    const railLineId = routeMapping.mapped.get(pair.routeId);
    if (railLineId === undefined) continue;

    const fromGroup = matchResult.matchedStopToGroup.get(pair.fromStopId);
    const toGroup = matchResult.matchedStopToGroup.get(pair.toStopId);
    if (fromGroup === undefined || toGroup === undefined) {
      skippedUnmatchedStopEdges++;
      continue;
    }
    if (fromGroup === toGroup) {
      skippedSelfLoopEdges++;
      continue;
    }

    const travel = resolveTravelMinutes(pair, warnings);
    if (travel === null) continue;
    const wait = resolveWaitMinutes(pair, headwayByKey, warnedMissingHeadway, warnings);

    edges.push({
      fromStationGroupId: fromGroup,
      toStationGroupId: toGroup,
      railLineId,
      edgeType: "ride",
      peakTravelMinutes: travel.peak,
      offpeakTravelMinutes: travel.offpeak,
      peakWaitMinutes: wait.peak,
      offpeakWaitMinutes: wait.offpeak,
      confidence: "high",
      peakSampleCount: pair.peakSampleCount,
      offpeakSampleCount: pair.offpeakSampleCount,
    });
  }

  warnings.push(...skippedEdgeWarnings(skippedUnmatchedStopEdges, skippedSelfLoopEdges));

  return {
    edges: withoutOccasionalExpresses(mergeVariantsOfSamePair(edges)),
    newRefs: matchResult.newRefs,
    warnings,
    unmatchedRefKeys: matchResult.unmatchedRefKeys,
    totalRefKeys: matchResult.totalRefKeys,
    unmappedRouteIds: routeMapping.unmapped,
  };
}
