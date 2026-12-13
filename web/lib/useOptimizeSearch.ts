"use client";

import { useEffect, useState } from "react";

import type { PlaceSuggestion, StationSuggestion } from "@tokyo/shared";
import { mapLifestyleAxes } from "@tokyo/shared";

import { parseSearchParams } from "./searchParams";
import type { ParsedSearchParams } from "./searchParams";
import type { DestinationChoice } from "./useDestinationSelection";
import {
  choiceFromPlace,
  choiceFromStation,
  useDestinationSelection,
  useRestoredStationCoordinates,
} from "./useDestinationSelection";
import { useDestinationAutocomplete } from "./useDestinationAutocomplete";
import { useOptimizeRequest } from "./useOptimizeRequest";
import { useSearchSettings } from "./useSearchSettings";

export function useOptimizeSearch() {
  const settings = useSearchSettings();
  const selection = useDestinationSelection();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const parsed = parseSearchParams(window.location.search);
    if (parsed.destination) selection.restoreDestination(parsed.destination);
    applyParsedSettings(parsed, settings);
    setHydrated(true);
  }, []);

  const optimization = useOptimizeRequest({
    ...settings,
    selectedDestination: selection.selectedDestination,
    hydrated,
  });
  const autocomplete = useDestinationAutocomplete({
    destQuery: selection.destQuery,
    committedQuery: selection.committedQuery,
    hasSelectedDestination: selection.selectedDestination !== null,
  });
  useRestoredStationCoordinates(
    hydrated,
    selection.selectedDestination,
    selection.destinationCoords,
    selection.setDestinationCoords,
  );

  function editDestinationQuery(value: string): void {
    if (value.trim().length > 0) autocomplete.clearSuggestions();
    selection.editQuery(value);
  }

  function clearDestination(): void {
    selection.clearSelection();
    autocomplete.resetSuggestions();
  }

  function commitChoice(choice: DestinationChoice): void {
    selection.commitChoice(choice);
    autocomplete.resetSuggestions();
  }

  return {
    destQuery: selection.destQuery,
    selectedDestination: selection.selectedDestination,
    placeSuggestions: autocomplete.placeSuggestions,
    placesLoading: autocomplete.placesLoading,
    stationFallback: autocomplete.stationFallback,
    stationFallbackLoading: autocomplete.stationFallbackLoading,
    showStationFallback: autocomplete.showStationFallback,
    autocompleteFailed: autocomplete.autocompleteFailed,
    trimmedDestQuery: autocomplete.trimmedDestQuery,
    editDestinationQuery,
    clearDestination,
    selectPlace: (place: PlaceSuggestion) => commitChoice(choiceFromPlace(place)),
    selectFallbackStation: (station: StationSuggestion) => commitChoice(choiceFromStation(station)),
    retryAutocomplete: autocomplete.retry,

    arrivalTime: settings.arrivalTime,
    setArrivalTime: settings.setArrivalTime,
    maxCommuteMinutes: settings.maxCommuteMinutes,
    setMaxCommuteMinutes: settings.setMaxCommuteMinutes,
    monthlyBudgetYen: settings.monthlyBudgetYen,
    setMonthlyBudgetYen: settings.setMonthlyBudgetYen,
    layout: settings.layout,
    setLayout: settings.setLayout,
    preferences: settings.preferences,
    setPreferences: settings.setPreferences,

    hydrated,
    isLoading: optimization.isLoading,
    error: optimization.error,
    response: optimization.response,
    resultDestinationLabel: optimization.resultDestinationLabel,
    destinationCoords: selection.destinationCoords,
    handleSubmit: optimization.handleSubmit,
  };
}

function applyParsedSettings(
  parsed: ParsedSearchParams,
  settings: ReturnType<typeof useSearchSettings>,
): void {
  if (parsed.arrivalTime !== null) settings.setArrivalTime(parsed.arrivalTime);
  if (parsed.maxCommuteMinutes !== null) settings.setMaxCommuteMinutes(parsed.maxCommuteMinutes);
  if (parsed.monthlyBudgetYen !== null) settings.setMonthlyBudgetYen(parsed.monthlyBudgetYen);
  if (parsed.layout !== null) settings.setLayout(parsed.layout);
  settings.setPreferences((current) =>
    mapLifestyleAxes((id) => parsed.preferenceOverrides[id] ?? current[id]),
  );
}

export type OptimizeSearch = ReturnType<typeof useOptimizeSearch>;
