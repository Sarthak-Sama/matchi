import { haversineMeters } from "@tokyo/shared";

import type { ParsedPoi } from "./parse.js";

export const DUPLICATE_RADIUS_M = 30;

function normaliseName(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

function distanceM(a: ParsedPoi, b: ParsedPoi): number {
  return haversineMeters(a.lat, a.lon, b.lat, b.lon);
}

// OSM often maps one building as both a node and a way; the node is kept. Unnamed POIs are never merged.
export function dedupePois(pois: readonly ParsedPoi[]): {
  readonly pois: readonly ParsedPoi[];
  readonly removed: number;
} {
  const nodesFirst = [...pois].sort(
    (a, b) => Number(a.osmType !== "node") - Number(b.osmType !== "node"),
  );
  const keptByKey = new Map<string, ParsedPoi[]>();
  const kept = new Set<ParsedPoi>();

  for (const poi of nodesFirst) {
    if (poi.name === null) {
      kept.add(poi);
      continue;
    }
    const key = `${poi.category}|${normaliseName(poi.name)}`;
    const sameKey = keptByKey.get(key) ?? [];
    if (sameKey.some((other) => distanceM(poi, other) <= DUPLICATE_RADIUS_M)) continue;
    sameKey.push(poi);
    keptByKey.set(key, sameKey);
    kept.add(poi);
  }

  return { pois: pois.filter((p) => kept.has(p)), removed: pois.length - kept.size };
}
