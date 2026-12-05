"use client";
import { useEffect, useRef, useState } from "react";
import type { PlaceSuggestion, PlacesResponse } from "@tokyo/shared";
import { getJson } from "../../../lib/api";

const SEARCH_DEBOUNCE_MS = 300;

/** Debounced place search; a response that arrives after a newer query started is ignored. */
export function usePlaceSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    const gen = ++generation.current;
    if (!trimmed) {
      setResults([]);
      setFailed(false);
      setSearching(false);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      setFailed(false);
      getJson<PlacesResponse>(`/v1/places?query=${encodeURIComponent(trimmed)}`)
        .then((data) => {
          if (gen === generation.current) setResults(data.results);
        })
        .catch(() => {
          if (gen === generation.current) {
            setResults([]);
            setFailed(true);
          }
        })
        .finally(() => {
          if (gen === generation.current) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      generation.current++;
    };
  }, [query]);

  return { query, setQuery, results, searching, failed };
}
