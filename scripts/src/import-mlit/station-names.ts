import type { MergedStationGroup } from "./station-merge.js";
import { STATION_ROMANIZATION } from "./station-romanization.js";

const ROMANIZED_BY_JA: ReadonlyMap<string, string> = new Map(
  STATION_ROMANIZATION.map((entry) => [entry.ja, entry.en]),
);

export function romanizedStationName(nameJa: string): string | undefined {
  return ROMANIZED_BY_JA.get(nameJa);
}

export interface RomanizedStationGroups {
  readonly groups: MergedStationGroup[];
  readonly missing: string[];
}

// Applied at write time, after merging, so stationGroupId (slugged from the merge-time nameEn)
// stays stable across imports.
export function applyStationRomanization(
  groups: readonly MergedStationGroup[],
): RomanizedStationGroups {
  const missing = new Set<string>();
  const romanized = groups.map((group) => {
    const nameEn = romanizedStationName(group.nameJa);
    if (nameEn !== undefined) return { ...group, nameEn };
    if (!/[A-Za-z]/.test(group.nameEn)) missing.add(group.nameJa);
    return group;
  });
  return { groups: romanized, missing: [...missing].sort() };
}
