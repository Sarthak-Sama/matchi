"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { HomeCard, HomeRanked, StationsResponse } from "@tokyo/shared";
import { getJson } from "../../../../lib/api";
import { WARD_SHAPES } from "../../../components/tokyo-wards";
import { commutes, moneyLines, placeLine } from "../../lib/homes";
import type { Anchor } from "../../lib/types";

const LARGE_DOTS = 20;
const ASPECT = 2;
// Wide enough to show a few wards around a single home.
const MIN_WIDTH = 200;

interface Point {
  x: number;
  y: number;
}

// The ward plate's own projection, from scripts/src/build-ward-plate.ts: Shinagawa plus its scale.
function toPlate(lat: number, lon: number): Point {
  return { x: 306.6 + (lon - 139.738961) * 1494.2, y: 361.7 - (lat - 35.628519) * 1838.1 };
}

const WARD_NAMES = WARD_SHAPES.map(({ code, nameEn, d }) => {
  const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const middle = (offset: number) => {
    const axis = numbers.filter((_, i) => i % 2 === offset);
    return (Math.min(...axis) + Math.max(...axis)) / 2;
  };
  return { code, nameEn, x: middle(0), y: middle(1) };
});

interface Stop extends Point {
  id: string;
  label: string;
}

function useStops(anchors: readonly Anchor[]): Stop[] {
  const [stops, setStops] = useState<Stop[]>([]);
  const key = JSON.stringify(
    anchors.map(({ id, label, stationId, point }) => [id, label, stationId, point]),
  );
  useEffect(() => {
    let active = true;
    const find = async ({ id, label, stationId, point }: Anchor): Promise<Stop[]> => {
      if (point) return [{ id, label, ...toPlate(point.lat, point.lon) }];
      if (!stationId || !label) return [];
      const query = new URLSearchParams({ query: label, limit: "10" });
      const { results } = await getJson<StationsResponse>(`/v1/stations?${query}`);
      const station = results.find((s) => s.stationGroupId === stationId);
      return station ? [{ id, label, ...toPlate(station.lat, station.lon) }] : [];
    };
    void Promise.all(anchors.map((anchor) => find(anchor).catch(() => []))).then((found) => {
      if (active) setStops(found.flat());
    });
    return () => {
      active = false;
    };
  }, [key]);
  return stops;
}

interface Dot extends Point {
  home: HomeRanked;
  card: HomeCard;
}

const GOLDEN_ANGLE = 2.39996;

function placeDots(homes: readonly HomeRanked[], cards: Record<string, HomeCard>): Dot[] {
  return homes.flatMap((home) => {
    const card = cards[home.houseId];
    if (!card || card.lat === null || card.lon === null) return [];
    return [{ home, card, ...toPlate(card.lat, card.lon) }];
  });
}

// Homes placed at the same station fan out around it, so each keeps its own dot.
function fanOut(dots: readonly Dot[], spacing: number): Dot[] {
  const taken = new Map<string, number>();
  return dots.map((dot) => {
    const spot = `${dot.x.toFixed(1)},${dot.y.toFixed(1)}`;
    const n = taken.get(spot) ?? 0;
    taken.set(spot, n + 1);
    const radius = spacing * Math.sqrt(n);
    return {
      ...dot,
      x: dot.x + radius * Math.cos(n * GOLDEN_ANGLE),
      y: dot.y + radius * Math.sin(n * GOLDEN_ANGLE),
    };
  });
}

function frameAround(points: readonly Point[]) {
  if (points.length === 0) return { x: 0, y: 125, width: 620, height: 310 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [left, right, top, bottom] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const width = Math.max((right - left) * 1.25, (bottom - top) * 1.35 * ASPECT, MIN_WIDTH);
  const height = width / ASPECT;
  return { x: (left + right - width) / 2, y: (top + bottom - height) / 2, width, height };
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function HomesMap({
  homes,
  cards,
  total,
  anchors,
  activeId,
  onActive,
  onSelect,
}: {
  homes: readonly HomeRanked[];
  cards: Record<string, HomeCard>;
  total: number;
  anchors: readonly Anchor[];
  activeId: string | null;
  onActive: (houseId: string | null) => void;
  onSelect: (home: HomeRanked, card: HomeCard) => void;
}) {
  const stops = useStops(anchors);
  const placed = useMemo(() => placeDots(homes, cards), [homes, cards]);
  const frame = useMemo(() => frameAround([...placed, ...stops]), [placed, stops]);
  const dots = useMemo(() => fanOut(placed, frame.width * 0.026), [placed, frame]);
  const wardNames = useMemo(() => {
    const covers = (ward: Point) => (point: Point) =>
      Math.abs(point.x - ward.x) < frame.width * 0.07 &&
      Math.abs(point.y - ward.y) < frame.height * 0.06;
    return WARD_NAMES.filter(
      (ward) =>
        !dots.some(covers(ward)) &&
        !stops.some(covers(ward)) &&
        !stops.some((stop) => covers(ward)({ x: stop.x, y: stop.y + frame.height * 0.09 })),
    );
  }, [dots, stops, frame]);
  const [stopAt, setStopAt] = useState(0);
  const mapRef = useRef<HTMLDivElement>(null);
  const active = dots.find((dot) => dot.home.houseId === activeId);
  const place = ({ x, y }: Point) => ({
    left: `${((x - frame.x) / frame.width) * 100}%`,
    top: `${((y - frame.y) / frame.height) * 100}%`,
  });
  // The map is one tab stop; arrows walk through the homes in rank order.
  const tabStop = Math.min(stopAt, dots.length - 1);

  function walk(e: KeyboardEvent, from: number) {
    const step = STEPS[e.key];
    if (!step) return;
    e.preventDefault();
    const to = (from + step + dots.length) % dots.length;
    setStopAt(to);
    mapRef.current?.querySelector<HTMLElement>(`[data-dot="${to}"]`)?.focus();
  }

  const unplaced = homes.length - dots.length;
  const notes = [
    homes.length < total && `The first ${homes.length} of ${total} homes`,
    unplaced > 0 && `${unplaced} without a location aren’t shown`,
    dots.some(({ card }) => card.precision !== "block") &&
      "Homes without an address sit by their station",
  ].filter(Boolean);

  return (
    <figure>
      <div
        ref={mapRef}
        role="group"
        aria-label={`Map of ${dots.length} homes. Use the arrow keys to move between them.`}
        className="relative isolate aspect-[2/1] w-full overflow-hidden rounded-xl border border-line bg-sage"
      >
        <svg
          aria-hidden
          viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`}
          className="absolute inset-0 size-full"
        >
          <g className="fill-paper-soft stroke-line-strong">
            {WARD_SHAPES.map((ward) => (
              <path
                key={ward.code}
                d={ward.d}
                fillRule="evenodd"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        </svg>
        {wardNames.map((ward) => (
          <span
            key={ward.code}
            aria-hidden
            style={place(ward)}
            className="pointer-events-none absolute -translate-1/2 font-mono text-[10px] text-ink-muted/80"
          >
            {ward.nameEn}
          </span>
        ))}
        {stops.map((stop) => (
          <span
            key={stop.id}
            aria-hidden
            style={place(stop)}
            className="pointer-events-none absolute z-20 -translate-1/2"
          >
            <span className="block size-3 rotate-45 border border-paper bg-ink" />
            <span className="absolute top-4 left-1/2 -translate-x-1/2 rounded-sm bg-ink px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-paper">
              {stop.label}
            </span>
          </span>
        ))}
        {dots.map((dot, i) => {
          const { home, card } = dot;
          const on = home.houseId === activeId;
          const trips = commutes(home.minutesByAnchor, anchors)
            .filter((trip) => trip.minutes !== null)
            .map((trip) => `${trip.minutes} min to ${trip.label}`);
          const large = i < LARGE_DOTS;
          return (
            <button
              key={home.houseId}
              type="button"
              data-dot={i}
              tabIndex={i === tabStop ? 0 : -1}
              style={{ ...place(dot), zIndex: on ? 40 : undefined }}
              aria-label={[
                card.name,
                `${moneyLines(home.stay).monthly} ${moneyLines(home.stay).per}`,
                ...trips,
              ].join(", ")}
              onMouseEnter={() => onActive(home.houseId)}
              onMouseLeave={() => onActive(null)}
              onFocus={() => {
                setStopAt(i);
                onActive(home.houseId);
              }}
              onBlur={() => onActive(null)}
              onKeyDown={(e) => walk(e, i)}
              onClick={() => onSelect(home, card)}
              className={`absolute grid -translate-1/2 place-items-center rounded-full ${large ? "z-10 size-6" : "size-4"}`}
            >
              <span
                className={`rounded-full ring-1 ring-paper transition-transform duration-200 motion-reduce:transition-none ${large ? "size-3" : "size-1.5"} ${on ? "scale-150 bg-vermilion ring-2" : "bg-moss"}`}
              />
            </button>
          );
        })}
        {active && (
          <p
            aria-hidden
            className={`pointer-events-none absolute inset-x-2 z-50 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-md bg-ink px-2.5 py-1.5 text-xs text-paper ${(active.y - frame.y) / frame.height > 0.55 ? "top-2" : "bottom-2"}`}
          >
            <b className="font-semibold">{active.card.name}</b> ·{" "}
            <span className="tnum">
              {moneyLines(active.home.stay).monthly} {moneyLines(active.home.stay).per}
            </span>{" "}
            · {placeLine(active.card)}
          </p>
        )}
      </div>
      <figcaption className="mt-1.5 text-xs text-ink-muted empty:hidden">
        {notes.length > 0 && `${notes.join(". ")}.`}
      </figcaption>
    </figure>
  );
}
