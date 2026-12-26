import {
  reverseDijkstra,
  type Anchor,
  type StationAccess,
  type TransitGraphs,
} from "@tokyo/shared";

import { graphFor, resolveAnchorTarget } from "../agent/anchor-times.js";
import type { DbPool } from "../db.js";

const KEPT_DESTINATIONS = 300;

type StationMinutes = ReadonlyMap<string, number>;
type Access = readonly (readonly StationAccess[])[];

interface KeptDestination {
  // Null where the place is outside our stations.
  stations: Promise<StationMinutes | null>;
  // The last inventory asked about. A new one replaces it.
  homes: { access: Access; minutes: Float32Array } | null;
}

export type CommutesFor = (
  anchors: readonly Anchor[],
  access: Access,
) => Promise<Record<string, Float32Array>>;

const keyOf = ({ period, stationId, point }: Anchor): string =>
  `${period}|${stationId ?? `${point?.lat.toFixed(5) ?? ""},${point?.lon.toFixed(5) ?? ""}`}`;

// One way, door to door: the walk to whichever of the home's own stations is quickest, then the
// train and the walk at the other end. NaN is not known.
export function minutesFrom(access: Access, stations: StationMinutes): Float32Array {
  return Float32Array.from(access, (stops) => {
    let best = Infinity;
    for (const stop of stops) {
      best = Math.min(best, (stations.get(stop.stationGroupId) ?? Infinity) + stop.walkMinutes);
    }
    return Number.isFinite(best) ? best : NaN;
  });
}

export function createCommutes(deps: { pool: DbPool; graphs: TransitGraphs }) {
  const destinations = new Map<string, KeptDestination>();

  const search = async (anchor: Anchor): Promise<StationMinutes | null> => {
    const target = await resolveAnchorTarget(deps.pool, anchor);
    if (!target) return null;
    const graph = graphFor(deps.graphs, anchor.period);
    const reached = reverseDijkstra(graph, target.destination.seeds);
    const minutes = new Map<string, number>();
    for (const id of graph.nodes) {
      const state = reached.get(id);
      if (state) minutes.set(id, state.totalMinutes);
    }
    return minutes;
  };

  const destinationOf = (anchor: Anchor): KeptDestination => {
    const key = keyOf(anchor);
    const known = destinations.get(key);
    const kept = known ?? { stations: search(anchor), homes: null };
    // The one used longest ago is the first to go.
    destinations.delete(key);
    destinations.set(key, kept);
    if (!known) {
      kept.stations.catch(() => destinations.delete(key));
      if (destinations.size > KEPT_DESTINATIONS) {
        destinations.delete(destinations.keys().next().value!);
      }
    }
    return kept;
  };

  const each = async (
    anchors: readonly Anchor[],
    minutesOf: (kept: KeptDestination, stations: StationMinutes) => Float32Array,
  ): Promise<Record<string, Float32Array>> => {
    const rows = await Promise.all(
      anchors.map(async (anchor) => {
        const kept = destinationOf(anchor);
        const stations = await kept.stations;
        return stations ? [[anchor.id, minutesOf(kept, stations)] as const] : [];
      }),
    );
    return Object.fromEntries(rows.flat());
  };

  // For the stored homes, which everyone shares.
  const shared: CommutesFor = (anchors, access) =>
    each(anchors, (kept, stations) => {
      if (kept.homes?.access !== access) {
        kept.homes = { access, minutes: minutesFrom(access, stations) };
      }
      return kept.homes.minutes;
    });
  // For one person's few homes: worked out afresh.
  const own: CommutesFor = (anchors, access) =>
    each(anchors, (_kept, stations) => minutesFrom(access, stations));
  return { shared, own };
}
