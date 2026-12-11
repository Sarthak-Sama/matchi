"use client";

import { useEffect, useMemo, useState } from "react";

import type { StationsResponse } from "@tokyo/shared";

import { getJson } from "../../../lib/api";
import { localityDisplayName } from "../../../lib/format";
import type { MapPin } from "../../components/mapPins";
import { ResultsMap } from "../../components/ResultsMap";
import { aboutYen } from "../lib/format";
import type { Anchor, ShortlistItem } from "../lib/types";

const MAX_AREAS_PER_BATCH = 10;

interface Destination {
  lat: number;
  lon: number;
  label: string;
}

function useAnchorDestination(anchor: Anchor | undefined): Destination | null {
  const [destination, setDestination] = useState<Destination | null>(null);
  const point = anchor?.point;
  const stationId = anchor?.stationId;
  const label = anchor?.label ?? "";
  const pointLat = point?.lat;
  const pointLon = point?.lon;
  useEffect(() => {
    let active = true;
    setDestination(null);
    if (pointLat !== undefined && pointLon !== undefined) {
      setDestination({ lat: pointLat, lon: pointLon, label });
      return;
    }
    if (!stationId || !label) return;
    getJson<StationsResponse>(`/v1/stations?query=${encodeURIComponent(label)}&limit=10`)
      .then(({ results }) => {
        const station = results.find((s) => s.stationGroupId === stationId);
        if (active && station) setDestination({ lat: station.lat, lon: station.lon, label });
      })
      .catch(() => undefined); // The map is still useful without the anchor marker.
    return () => {
      active = false;
    };
  }, [pointLat, pointLon, stationId, label]);
  return destination;
}

function useAreaPolygons(ids: readonly string[]): Map<string, unknown> {
  const [polygons, setPolygons] = useState(new Map<string, unknown>());
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    let active = true;
    getJson<{ results: { localityId: string; polygon: unknown }[] }>(
      `/v1/localities?ids=${encodeURIComponent(key)}`,
    )
      .then(({ results }) => {
        if (active) setPolygons(new Map(results.map((r) => [r.localityId, r.polygon])));
      })
      .catch(() => undefined); // Pins still show at the area centres without outlines.
    return () => {
      active = false;
    };
  }, [key]);
  return polygons;
}

function toMapPin(item: ShortlistItem, rank: number, polygon: unknown): MapPin {
  const commute =
    item.commuteMinutes === null ? "no commute set" : `${Math.round(item.commuteMinutes)} min`;
  const detail = `${commute} · ${aboutYen(item.rentYen)}/mo`;
  return {
    id: item.localityId,
    rank,
    name: localityDisplayName(item.nameEn ?? item.nameJa, item.nameJa),
    centroid: { lat: item.lat, lon: item.lon },
    polygon: polygon ?? null,
    ariaDetail: detail,
    tooltipDetail: detail,
    topCaption: detail,
  };
}

export function ShortlistMap({
  shortlist,
  anchor,
  onSelect,
}: {
  shortlist: readonly ShortlistItem[];
  anchor: Anchor | undefined;
  onSelect: (localityId: string) => void;
}) {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const items = useMemo(() => shortlist.slice(0, MAX_AREAS_PER_BATCH), [shortlist]);
  const polygons = useAreaPolygons(useMemo(() => items.map((i) => i.localityId), [items]));
  const destination = useAnchorDestination(anchor);
  const pins = useMemo(
    () => items.map((item, i) => toMapPin(item, i + 1, polygons.get(item.localityId))),
    [items, polygons],
  );
  return (
    <div className="mt-4 h-72 border border-line">
      <ResultsMap
        pins={pins}
        destination={destination}
        highlightedId={highlightedId}
        onHighlight={setHighlightedId}
        onSelect={onSelect}
        expanded
      />
    </div>
  );
}
