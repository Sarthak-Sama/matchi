import { useEffect, useState } from "react";

import type { PlaceSuggestion, StationsResponse, StationSuggestion } from "@tokyo/shared";

import { getJson } from "./api";
import { bilingualLabel } from "./format";

export type SelectedDestination =
  | { readonly kind: "station"; readonly stationGroupId: string; readonly label: string }
  | { readonly kind: "point"; readonly lat: number; readonly lon: number; readonly label: string };

export interface DestinationCoordinates {
  readonly lat: number;
  readonly lon: number;
}

export interface DestinationChoice {
  readonly destination: SelectedDestination;
  readonly query: string;
  readonly coordinates: DestinationCoordinates;
}

function destinationFromPlace(place: PlaceSuggestion): SelectedDestination {
  if (place.kind === "station") {
    return {
      kind: "station",
      stationGroupId: place.id,
      label: bilingualLabel(place.name, place.nameJa),
    };
  }
  return { kind: "point", lat: place.lat, lon: place.lon, label: place.name };
}

export function choiceFromPlace(place: PlaceSuggestion): DestinationChoice {
  return {
    destination: destinationFromPlace(place),
    query: place.name,
    coordinates: { lat: place.lat, lon: place.lon },
  };
}

export function choiceFromStation(station: StationSuggestion): DestinationChoice {
  return {
    destination: {
      kind: "station",
      stationGroupId: station.stationGroupId,
      label: bilingualLabel(station.nameEn, station.nameJa),
    },
    query: station.nameEn,
    coordinates: { lat: station.lat, lon: station.lon },
  };
}

export function useDestinationSelection() {
  const [destQuery, setDestQuery] = useState("");
  const [selectedDestination, setSelectedDestination] = useState<SelectedDestination | null>(null);
  const [committedQuery, setCommittedQuery] = useState<string | null>(null);
  const [destinationCoords, setDestinationCoords] = useState<DestinationCoordinates | null>(null);

  function restoreDestination(destination: SelectedDestination): void {
    setSelectedDestination(destination);
    setDestQuery(destination.label);
    setCommittedQuery(destination.label);
    if (destination.kind === "point") {
      setDestinationCoords({ lat: destination.lat, lon: destination.lon });
    }
  }

  function editQuery(value: string): void {
    setDestQuery(value);
    setSelectedDestination(null);
    setCommittedQuery(null);
    setDestinationCoords(null);
  }

  function clearSelection(): void {
    editQuery("");
  }

  function commitChoice({ destination, query, coordinates }: DestinationChoice): void {
    setSelectedDestination(destination);
    setDestQuery(query);
    setCommittedQuery(query);
    setDestinationCoords(coordinates);
  }

  return {
    destQuery,
    selectedDestination,
    committedQuery,
    destinationCoords,
    setDestinationCoords,
    restoreDestination,
    editQuery,
    clearSelection,
    commitChoice,
  };
}

export function useRestoredStationCoordinates(
  hydrated: boolean,
  selectedDestination: SelectedDestination | null,
  destinationCoords: DestinationCoordinates | null,
  setDestinationCoords: (coords: DestinationCoordinates) => void,
): void {
  useEffect(() => {
    if (
      !hydrated ||
      !selectedDestination ||
      selectedDestination.kind !== "station" ||
      destinationCoords !== null
    ) {
      return;
    }
    const stationGroupId = selectedDestination.stationGroupId;
    getJson<StationsResponse>(
      `/v1/stations?query=${encodeURIComponent(selectedDestination.label)}&limit=10`,
    )
      .then((data) => {
        const match = data.results.find((result) => result.stationGroupId === stationGroupId);
        if (match) setDestinationCoords({ lat: match.lat, lon: match.lon });
      })
      .catch(() => {});
  }, [hydrated]);
}
