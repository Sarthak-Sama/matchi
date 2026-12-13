import { romanizedKey } from "@tokyo/shared";
import type { AreaFeatures } from "@tokyo/shared";

const MATCH_EXACT = 3;
const MATCH_PREFIX = 2;
const MATCH_CONTAINS = 1;
const MATCH_WARD = 0;
const MATCH_NONE = -1;

const normalized = (text: string | null | undefined): string =>
  (text ?? "").normalize("NFKC").toLowerCase();

type TextTest = (text: string, query: string) => boolean;
const isEqual: TextTest = (text, query) => text === query;
const startsWith: TextTest = (text, query) => text.startsWith(query);
const includes: TextTest = (text, query) => text.includes(query);

function matchScore(area: AreaFeatures, query: string, queryKey: string): number {
  const useKey = queryKey !== "";
  const names = [normalized(area.name_en), normalized(area.name_ja)];
  const nameKey = useKey ? romanizedKey(area.name_en ?? "") : "";
  const wardNames = [normalized(area.ward_name_en), normalized(area.ward_name_ja)];
  const wardKey = useKey ? romanizedKey(area.ward_name_en ?? "") : "";
  const nameMatches = (test: TextTest): boolean =>
    names.some((name) => test(name, query)) || (useKey && test(nameKey, queryKey));
  if (nameMatches(isEqual)) return MATCH_EXACT;
  if (nameMatches(startsWith)) return MATCH_PREFIX;
  if (nameMatches(includes)) return MATCH_CONTAINS;
  const wardMatches =
    wardNames.some((name) => includes(name, query)) || (useKey && includes(wardKey, queryKey));
  return wardMatches ? MATCH_WARD : MATCH_NONE;
}

export function searchAreas(
  areas: readonly AreaFeatures[],
  query: string,
  limit: number,
): AreaFeatures[] {
  const normalizedQuery = normalized(query);
  const queryKey = romanizedKey(query);
  const scored = areas
    .map((area) => ({ area, score: matchScore(area, normalizedQuery, queryKey) }))
    .filter((match) => match.score !== MATCH_NONE);
  scored.sort((a, b) => b.score - a.score || a.area.locality_id.localeCompare(b.area.locality_id));
  return scored.slice(0, limit).map((match) => match.area);
}
