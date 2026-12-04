import type { ParsedPoi } from "./parse.js";

export const DUPLICATE_RADIUS_M = 30;

const EARTH_RADIUS_M = 6_371_000;

function normaliseName(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

function distanceM(a: ParsedPoi, b: ParsedPoi): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

// OSM often maps a building as both a node and a way. POIs of one category
// whose normalised names match within DUPLICATE_RADIUS_M are one place; nodes
// are kept in preference to ways and relations. Unnamed POIs are never merged.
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
