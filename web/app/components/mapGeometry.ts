import type { MapPin } from "./mapPins";

export const VIEW_W = 1000;
export const VIEW_H = 720;

const MIN_PIN_DISTANCE = 46;
const PIN_EDGE_MARGIN = 28;
const MAX_DISPLACEMENT_RINGS = 4;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface PinPlacement {
  readonly anchor: Point;
  readonly display: Point;
}

export interface Projection {
  readonly project: (lat: number, lon: number) => Point;
}

type Ring = readonly (readonly number[])[];
type PolygonCoords = readonly Ring[];

export interface MultiPolygon {
  readonly type: "MultiPolygon";
  readonly coordinates: readonly PolygonCoords[];
}

export function asMultiPolygon(value: unknown): MultiPolygon | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, coordinates } = value as { type?: unknown; coordinates?: unknown };
  return type === "MultiPolygon" && Array.isArray(coordinates) ? (value as MultiPolygon) : null;
}

interface GeoBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

function extendBounds(bounds: GeoBounds, lat: number, lon: number): void {
  if (lon < bounds.minLon) bounds.minLon = lon;
  if (lon > bounds.maxLon) bounds.maxLon = lon;
  if (lat < bounds.minLat) bounds.minLat = lat;
  if (lat > bounds.maxLat) bounds.maxLat = lat;
}

function boundsOf(pins: readonly MapPin[], destination: Point | null): GeoBounds | null {
  const bounds: GeoBounds = {
    minLon: Infinity,
    maxLon: -Infinity,
    minLat: Infinity,
    maxLat: -Infinity,
  };

  for (const pin of pins) {
    extendBounds(bounds, pin.centroid.lat, pin.centroid.lon);
    const polygon = asMultiPolygon(pin.polygon);
    for (const point of polygon?.coordinates.flat(2) ?? []) {
      const lon = point[0];
      const lat = point[1];
      if (lon !== undefined && lat !== undefined) extendBounds(bounds, lat, lon);
    }
  }
  if (destination) extendBounds(bounds, destination.y, destination.x);
  return Number.isFinite(bounds.minLon) ? bounds : null;
}

export function buildProjection(pins: readonly MapPin[], destination: Point | null): Projection {
  const bounds = boundsOf(pins, destination);
  if (!bounds) return { project: () => ({ x: VIEW_W / 2, y: VIEW_H / 2 }) };

  const { minLon, maxLon, minLat, maxLat } = bounds;
  const midLat = (minLat + maxLat) / 2;
  const lonScale = Math.cos((midLat * Math.PI) / 180);

  const spanLon = Math.max((maxLon - minLon) * lonScale, 0.001);
  const spanLat = Math.max(maxLat - minLat, 0.001);
  const padX = spanLon * 0.09;
  const padY = spanLat * 0.09;
  const scale = Math.min(VIEW_W / (spanLon + padX * 2), VIEW_H / (spanLat + padY * 2));
  const offsetX = (VIEW_W - spanLon * scale) / 2;
  const offsetY = (VIEW_H - spanLat * scale) / 2;

  return {
    project: (lat, lon) => ({
      x: offsetX + (lon - minLon) * lonScale * scale,
      y: offsetY + (maxLat - lat) * scale,
    }),
  };
}

export function polygonPath(polygon: MultiPolygon, projection: Projection): string {
  const parts: string[] = [];
  for (const poly of polygon.coordinates) {
    for (const ring of poly) {
      ring.forEach((point, index) => {
        const lon = point[0];
        const lat = point[1];
        if (lon === undefined || lat === undefined) return;
        const { x, y } = projection.project(lat, lon);
        parts.push(`${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
      });
      parts.push("Z");
    }
  }
  return parts.join(" ");
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function displacementCandidates(anchor: Point, index: number): Point[] {
  const candidates: Point[] = [anchor];
  for (let ring = 1; ring <= MAX_DISPLACEMENT_RINGS; ring += 1) {
    const radius = ring * MIN_PIN_DISTANCE * 0.72;
    const steps = 8 + ring * 4;
    for (let step = 0; step < steps; step += 1) {
      const angle = (Math.PI * 2 * step) / steps + index * 0.71;
      candidates.push({
        x: Math.min(
          VIEW_W - PIN_EDGE_MARGIN,
          Math.max(PIN_EDGE_MARGIN, anchor.x + Math.cos(angle) * radius),
        ),
        y: Math.min(
          VIEW_H - PIN_EDGE_MARGIN,
          Math.max(PIN_EDGE_MARGIN, anchor.y + Math.sin(angle) * radius),
        ),
      });
    }
  }
  return candidates;
}

export function placePins(points: readonly Point[]): PinPlacement[] {
  const placed: Point[] = [];

  return points.map((anchor, index) => {
    const display =
      displacementCandidates(anchor, index).find((candidate) =>
        placed.every((other) => distance(candidate, other) >= MIN_PIN_DISTANCE),
      ) ?? anchor;
    placed.push(display);
    return { anchor, display };
  });
}
