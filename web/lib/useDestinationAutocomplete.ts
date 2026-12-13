import { useCallback, useEffect, useRef, useState } from "react";

import type {
  PlacesResponse,
  PlaceSuggestion,
  StationsResponse,
  StationSuggestion,
} from "@tokyo/shared";

import { getJson } from "./api";
import { createRequestGeneration } from "./requestGeneration";

const AUTOCOMPLETE_DEBOUNCE_MS = 300;

interface AutocompleteInputs {
  readonly destQuery: string;
  readonly committedQuery: string | null;
  readonly hasSelectedDestination: boolean;
}

interface AutocompleteSetters {
  readonly setPlaceSuggestions: (places: PlaceSuggestion[]) => void;
  readonly setPlacesLoading: (loading: boolean) => void;
  readonly setStationFallback: (stations: StationSuggestion[]) => void;
  readonly setStationFallbackLoading: (loading: boolean) => void;
  readonly setAutocompleteFailed: (failed: boolean) => void;
}

function searchStationFallback(
  query: string,
  isCurrent: () => boolean,
  setters: AutocompleteSetters,
): void {
  if (!isCurrent()) return;
  setters.setStationFallbackLoading(true);
  getJson<StationsResponse>(`/v1/stations?query=${encodeURIComponent(query)}&limit=8`)
    .then((data) => {
      if (isCurrent()) setters.setStationFallback(data.results);
    })
    .catch(() => {
      if (!isCurrent()) return;
      setters.setStationFallback([]);
      setters.setAutocompleteFailed(true);
    })
    .finally(() => {
      if (isCurrent()) setters.setStationFallbackLoading(false);
    });
}

function searchPlaces(query: string, isCurrent: () => boolean, setters: AutocompleteSetters): void {
  if (!isCurrent()) return;
  setters.setPlacesLoading(true);
  setters.setAutocompleteFailed(false);
  getJson<PlacesResponse>(`/v1/places?query=${encodeURIComponent(query)}`)
    .then((data) => {
      if (!isCurrent()) return;
      setters.setPlaceSuggestions(data.results);
      if (data.results.length === 0) {
        searchStationFallback(query, isCurrent, setters);
      } else {
        setters.setStationFallback([]);
      }
    })
    .catch(() => {
      if (!isCurrent()) return;
      setters.setPlaceSuggestions([]);
      searchStationFallback(query, isCurrent, setters);
    })
    .finally(() => {
      if (isCurrent()) setters.setPlacesLoading(false);
    });
}

export function useDestinationAutocomplete({
  destQuery,
  committedQuery,
  hasSelectedDestination,
}: AutocompleteInputs) {
  const requestGeneration = useRef(createRequestGeneration());

  const [placeSuggestions, setPlaceSuggestions] = useState<PlaceSuggestion[]>([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [stationFallback, setStationFallback] = useState<StationSuggestion[]>([]);
  const [stationFallbackLoading, setStationFallbackLoading] = useState(false);
  const [autocompleteFailed, setAutocompleteFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const setters: AutocompleteSetters = {
    setPlaceSuggestions,
    setPlacesLoading,
    setStationFallback,
    setStationFallbackLoading,
    setAutocompleteFailed,
  };

  useEffect(() => {
    const generation = requestGeneration.current.begin();
    const isCurrent = () => requestGeneration.current.isCurrent(generation);

    if (committedQuery !== null && destQuery === committedQuery) {
      setPlacesLoading(false);
      setStationFallbackLoading(false);
      return;
    }
    const trimmed = destQuery.trim();
    setPlacesLoading(false);
    setStationFallbackLoading(false);
    if (trimmed.length === 0) {
      setPlaceSuggestions([]);
      setStationFallback([]);
      setAutocompleteFailed(false);
      return;
    }

    const handle = setTimeout(
      () => searchPlaces(trimmed, isCurrent, setters),
      AUTOCOMPLETE_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(handle);
      if (isCurrent()) requestGeneration.current.begin();
    };
  }, [destQuery, committedQuery, retryToken]);

  const retry = useCallback(() => {
    setAutocompleteFailed(false);
    setRetryToken((token) => token + 1);
  }, []);

  function clearSuggestions(): void {
    setPlaceSuggestions([]);
    setStationFallback([]);
  }

  function resetSuggestions(): void {
    clearSuggestions();
    setAutocompleteFailed(false);
  }

  const trimmedDestQuery = destQuery.trim();
  const showStationFallback =
    !placesLoading &&
    !hasSelectedDestination &&
    trimmedDestQuery.length > 0 &&
    placeSuggestions.length === 0;

  return {
    placeSuggestions,
    placesLoading,
    stationFallback,
    stationFallbackLoading,
    autocompleteFailed,
    showStationFallback,
    trimmedDestQuery,
    clearSuggestions,
    resetSuggestions,
    retry,
  };
}
