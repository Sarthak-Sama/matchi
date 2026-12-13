import type { Importance, Layout, LifestyleAxisId } from "@tokyo/shared";
import { IMPORTANCE_OPTIONS, LAYOUT_IDS, LIFESTYLE_AXIS_IDS } from "@tokyo/shared";

import type { SelectedDestination } from "./useDestinationSelection";

const QUERY_KEYS = {
  dest: "dest",
  destLabel: "destLabel",
  destLat: "destLat",
  destLon: "destLon",
  arrival: "arrival",
  maxCommute: "maxCommute",
  budget: "budget",
  layout: "layout",
} as const;

export interface ParsedSearchParams {
  readonly destination: SelectedDestination | null;
  readonly arrivalTime: string | null;
  readonly maxCommuteMinutes: number | null;
  readonly monthlyBudgetYen: number | null;
  readonly layout: Layout | null;
  readonly preferenceOverrides: Partial<Record<LifestyleAxisId, Importance>>;
}

function parseLayout(value: string | null): Layout | null {
  if (value && (LAYOUT_IDS as readonly string[]).includes(value)) return value as Layout;
  return null;
}

function parseDestination(params: URLSearchParams): SelectedDestination | null {
  const stationId = params.get(QUERY_KEYS.dest);
  const lat = params.get(QUERY_KEYS.destLat);
  const lon = params.get(QUERY_KEYS.destLon);
  const label = params.get(QUERY_KEYS.destLabel);
  const parsedLat = lat === null ? null : Number(lat);
  const parsedLon = lon === null ? null : Number(lon);

  if (
    parsedLat !== null &&
    parsedLon !== null &&
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon)
  ) {
    return { kind: "point", lat: parsedLat, lon: parsedLon, label: label ?? "Destination point" };
  }
  if (stationId) {
    return { kind: "station", stationGroupId: stationId, label: label ?? stationId };
  }
  return null;
}

function parsePreferenceOverrides(
  params: URLSearchParams,
): Partial<Record<LifestyleAxisId, Importance>> {
  const overrides: Partial<Record<LifestyleAxisId, Importance>> = {};
  for (const id of LIFESTYLE_AXIS_IDS) {
    const value = params.get(id);
    if (value && IMPORTANCE_OPTIONS.includes(value as Importance)) {
      overrides[id] = value as Importance;
    }
  }
  return overrides;
}

// maxCommute and budget skip finiteness checks: an invalid value such as ?maxCommute=abc yields NaN.
export function parseSearchParams(search: string): ParsedSearchParams {
  const params = new URLSearchParams(search);
  const arrival = params.get(QUERY_KEYS.arrival);
  const maxCommute = params.get(QUERY_KEYS.maxCommute);
  const budget = params.get(QUERY_KEYS.budget);

  return {
    destination: parseDestination(params),
    arrivalTime: arrival ? arrival : null,
    maxCommuteMinutes: maxCommute ? Number(maxCommute) : null,
    monthlyBudgetYen: budget ? Number(budget) : null,
    layout: parseLayout(params.get(QUERY_KEYS.layout)),
    preferenceOverrides: parsePreferenceOverrides(params),
  };
}

export interface SearchQueryStringInputs {
  readonly selectedDestination: SelectedDestination;
  readonly arrivalTime: string;
  readonly maxCommuteMinutes: number;
  readonly monthlyBudgetYen: number;
  readonly layout: Layout;
  readonly preferences: Record<LifestyleAxisId, Importance | undefined>;
}

export function buildSearchQueryString(inputs: SearchQueryStringInputs): string {
  const {
    selectedDestination,
    arrivalTime,
    maxCommuteMinutes,
    monthlyBudgetYen,
    layout,
    preferences,
  } = inputs;

  const params = new URLSearchParams({
    [QUERY_KEYS.destLabel]: selectedDestination.label,
    [QUERY_KEYS.arrival]: arrivalTime,
    [QUERY_KEYS.maxCommute]: String(maxCommuteMinutes),
    [QUERY_KEYS.budget]: String(monthlyBudgetYen),
    [QUERY_KEYS.layout]: layout,
  });
  if (selectedDestination.kind === "station") {
    params.set(QUERY_KEYS.dest, selectedDestination.stationGroupId);
  } else {
    params.set(QUERY_KEYS.destLat, String(selectedDestination.lat));
    params.set(QUERY_KEYS.destLon, String(selectedDestination.lon));
  }
  for (const id of LIFESTYLE_AXIS_IDS) {
    const importance = preferences[id];
    if (importance !== undefined) params.set(id, importance);
  }
  return params.toString();
}
