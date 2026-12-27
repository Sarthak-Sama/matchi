import { reverseDijkstra } from "@tokyo/shared";
import type { Anchor, TransitGraphs } from "@tokyo/shared";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import type { Destination, localityCommute } from "../routes/lib/candidates.js";
import { graphFor, loadSamples, resolveAnchorTarget, routedCommutes } from "./anchor-times.js";

export interface RouteLine {
  operatorJa: string;
  lineJa: string;
  peakPercent: number | null;
}

export interface RouteFact {
  anchorId: string;
  mode: "transit" | "walk";
  transfers: number;
  lines: RouteLine[];
}

export type ComputeRouteFacts = (
  anchors: readonly Anchor[],
  localityIds: readonly string[],
) => Promise<Map<string, RouteFact[]>>;

export interface RouteFactsDeps {
  pool: DbPool;
  graphs: TransitGraphs;
}

const LINES_SQL = `
  SELECT rl.rail_line_id AS id, rl.operator AS "operatorJa", rl.name_ja AS "lineJa", max(lc.peak_rate_pct) AS "peakPercent"
  FROM public.rail_lines rl LEFT JOIN public.line_crowding lc ON lc.rail_line_id = rl.rail_line_id
  GROUP BY rl.rail_line_id, rl.operator, rl.name_ja
  UNION ALL
  SELECT rail_line_id, operator, name_ja, NULL FROM public.wider_lines
`;

async function loadLines(pool: DbPool): Promise<Map<string, RouteLine>> {
  const rows = await rowsOf<RouteLine & { id: string }>(pool, LINES_SQL);
  return new Map(rows.map(({ id, ...line }) => [id, line]));
}

type RoutedCommute = NonNullable<ReturnType<typeof localityCommute>>;

function routeFactOf(
  anchorId: string,
  commute: RoutedCommute,
  lineInfo: ReadonlyMap<string, RouteLine>,
): RouteFact {
  if (commute.mode === "walk") return { anchorId, mode: "walk", transfers: 0, lines: [] };
  const lineIds = new Set(
    (commute.path ?? []).flatMap((hop) => (hop.lineName === null ? [] : [hop.lineName])),
  );
  const lines = [...lineIds]
    .map((lineId) => lineInfo.get(lineId))
    .filter((line): line is RouteLine => line !== undefined);
  return { anchorId, mode: "transit", transfers: commute.transferCount, lines };
}

type ReverseDijkstra = ReturnType<typeof reverseDijkstra>;

function dijkstraCache(graphs: TransitGraphs) {
  const cache = new Map<string, ReverseDijkstra>();
  return (anchor: Anchor, target: { key: string; destination: Destination }): ReverseDijkstra => {
    const key = `${anchor.period}|${target.key}`;
    let dijkstra = cache.get(key);
    if (dijkstra === undefined) {
      dijkstra = reverseDijkstra(graphFor(graphs, anchor.period), target.destination.seeds);
      cache.set(key, dijkstra);
    }
    return dijkstra;
  };
}

export function createComputeRouteFacts(deps: RouteFactsDeps): ComputeRouteFacts {
  let linesPromise: Promise<Map<string, RouteLine>> | null = null;
  const getLines = (): Promise<Map<string, RouteLine>> => {
    linesPromise ??= loadLines(deps.pool).catch(() => {
      linesPromise = null;
      return new Map<string, RouteLine>();
    });
    return linesPromise;
  };

  const dijkstraFor = dijkstraCache(deps.graphs);

  return async (anchors, localityIds) => {
    const out = new Map<string, RouteFact[]>();
    if (anchors.length === 0 || localityIds.length === 0) return out;
    const samples = await loadSamples(deps.pool, localityIds);
    const lineInfo = await getLines();
    for (const anchor of anchors) {
      const target = await resolveAnchorTarget(deps.pool, anchor);
      if (target === null) continue;
      const commutes = routedCommutes(
        dijkstraFor(anchor, target),
        target.destination,
        samples,
        localityIds,
      );
      for (const [i, commute] of commutes.entries()) {
        if (commute === null) continue;
        const id = localityIds[i]!;
        const facts = out.get(id) ?? [];
        facts.push(routeFactOf(anchor.id, commute, lineInfo));
        out.set(id, facts);
      }
    }
    return out;
  };
}

const ROUTE_LABEL =
  "MLIT peak-hour load of the busiest section of the most crowded line on this route, percent of capacity; your part may be quieter";

export function formatRouteFact(fact: RouteFact): Record<string, unknown> {
  const formatted = {
    anchor_id: fact.anchorId,
    mode: fact.mode,
    transfers: fact.transfers,
    transfers_label: "train changes on this commute; already counted in the minutes",
    lines: fact.lines.map((line) => ({
      untrusted_text: { operator_ja: line.operatorJa, line_ja: line.lineJa },
    })),
  };
  const crowded = fact.lines
    .filter((line) => line.peakPercent !== null)
    .sort((a, b) => (b.peakPercent ?? 0) - (a.peakPercent ?? 0))[0];
  if (crowded === undefined) return formatted;
  return {
    ...formatted,
    busiest_line_peak_percent: crowded.peakPercent,
    busiest_line: { untrusted_text: { operator_ja: crowded.operatorJa, line_ja: crowded.lineJa } },
    busiest_line_label: ROUTE_LABEL,
  };
}
