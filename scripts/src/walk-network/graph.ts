// A walking graph and bounded shortest-path catchments. Straight circles overcount across rivers,
// rail lines and expressways, because a person cannot walk through them.
import path from "node:path";

import { haversineMeters } from "@tokyo/shared";

import { DATA_DIR } from "../data-catalog.js";

export const WALK_DIR = path.join(DATA_DIR, "raw", "osm-walk");

const M_PER_DEG_LAT = 111_195;
const GRID_CELL_M = 100;
const DEFAULT_LAT = 35.68;
// Components smaller than this (parking lots, private loops) are never snapped to.
const MIN_SNAP_COMPONENT_NODES = 100;

export interface WalkPoint {
  readonly lat: number;
  readonly lon: number;
}

export interface WalkGraph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly lat: Float64Array;
  readonly lon: Float64Array;
  /** CSR adjacency: neighbours of node i are adj[offsets[i] .. offsets[i + 1]). */
  readonly offsets: Int32Array;
  readonly adj: Int32Array;
  readonly weights: Float32Array;
  /** Nodes that snapping may use: those in a component of at least MIN_SNAP_COMPONENT_NODES. */
  readonly usable: Uint8Array;
  readonly grid: Map<number, number[]>;
  readonly cosLat: number;
}

interface Csr {
  readonly offsets: Int32Array;
  readonly adj: Int32Array;
  readonly weights: Float32Array;
}

function cellKey(ix: number, iy: number): number {
  return ix * 1_000_003 + iy;
}

function buildCsr(
  nodeCount: number,
  from: readonly number[],
  to: readonly number[],
  length: readonly number[],
): Csr {
  const edgeCount = from.length;
  const offsets = new Int32Array(nodeCount + 1);
  for (let e = 0; e < edgeCount; e++) {
    offsets[from[e]! + 1]!++;
    offsets[to[e]! + 1]!++;
  }
  for (let i = 0; i < nodeCount; i++) offsets[i + 1]! += offsets[i]!;

  const next = offsets.slice(0, nodeCount);
  const adj = new Int32Array(2 * edgeCount);
  const weights = new Float32Array(2 * edgeCount);
  for (let e = 0; e < edgeCount; e++) {
    const a = from[e]!;
    const b = to[e]!;
    adj[next[a]!] = b;
    weights[next[a]!++] = length[e]!;
    adj[next[b]!] = a;
    weights[next[b]!++] = length[e]!;
  }
  return { offsets, adj, weights };
}

/** Connected components by iterative flood fill: the component of each node and each component's size. */
function labelComponents(
  nodeCount: number,
  { offsets, adj }: Csr,
): { component: Int32Array; sizes: number[] } {
  const component = new Int32Array(nodeCount).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < nodeCount; start++) {
    if (component[start]! >= 0) continue;
    const id = sizes.length;
    let size = 0;
    component[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const u = stack.pop()!;
      size++;
      for (let k = offsets[u]!; k < offsets[u + 1]!; k++) {
        const v = adj[k]!;
        if (component[v]! < 0) {
          component[v] = id;
          stack.push(v);
        }
      }
    }
    sizes.push(size);
  }
  return { component, sizes };
}

function buildSnapGrid(
  lat: Float64Array,
  lon: Float64Array,
  usable: Uint8Array,
  cosLat: number,
): Map<number, number[]> {
  const grid = new Map<number, number[]>();
  for (let i = 0; i < lat.length; i++) {
    if (!usable[i]) continue;
    const key = cellKey(
      Math.floor((lon[i]! * cosLat * M_PER_DEG_LAT) / GRID_CELL_M),
      Math.floor((lat[i]! * M_PER_DEG_LAT) / GRID_CELL_M),
    );
    const cell = grid.get(key);
    if (cell) cell.push(i);
    else grid.set(key, [i]);
  }
  return grid;
}

/** Streaming builder: add tiles of ways one at a time, so no more than one tile is held as JSON. */
export class WalkGraphBuilder {
  private readonly ids = new Map<number, number>();
  private readonly seenWays = new Set<number>();
  private readonly lats: number[] = [];
  private readonly lons: number[] = [];
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly length: number[] = [];

  /** `points[i]` is the position of `nodes[i]`; a null point (outside the query area) breaks the way there. */
  addWay(wayId: number, nodes: readonly number[], points: readonly (WalkPoint | null)[]): void {
    if (this.seenWays.has(wayId)) return;
    this.seenWays.add(wayId);
    let prev = -1;
    for (const [i, osmId] of nodes.entries()) {
      const point = points[i];
      if (!point) {
        prev = -1;
        continue;
      }
      let idx = this.ids.get(osmId);
      if (idx === undefined) {
        idx = this.lats.length;
        this.ids.set(osmId, idx);
        this.lats.push(point.lat);
        this.lons.push(point.lon);
      }
      if (prev >= 0 && prev !== idx) {
        this.from.push(prev);
        this.to.push(idx);
        this.length.push(haversineMeters(this.lats[prev]!, this.lons[prev]!, point.lat, point.lon));
      }
      prev = idx;
    }
  }

  build(minComponentNodes = MIN_SNAP_COMPONENT_NODES): WalkGraph {
    const nodeCount = this.lats.length;
    const csr = buildCsr(nodeCount, this.from, this.to, this.length);
    const lat = Float64Array.from(this.lats);
    const lon = Float64Array.from(this.lons);

    const { component, sizes } = labelComponents(nodeCount, csr);
    const usable = new Uint8Array(nodeCount);
    for (let i = 0; i < nodeCount; i++) {
      usable[i] = sizes[component[i]!]! >= minComponentNodes ? 1 : 0;
    }

    const meanLat = nodeCount > 0 ? lat.reduce((a, b) => a + b, 0) / nodeCount : DEFAULT_LAT;
    const cosLat = Math.cos((meanLat * Math.PI) / 180);
    const grid = buildSnapGrid(lat, lon, usable, cosLat);
    return { nodeCount, edgeCount: this.from.length, lat, lon, ...csr, usable, grid, cosLat };
  }
}

export interface Snap {
  readonly node: number;
  readonly distM: number;
}

/** Nearest usable node within maxM, or null. */
export function snapToNode(g: WalkGraph, lon: number, lat: number, maxM: number): Snap | null {
  const cx = Math.floor((lon * g.cosLat * M_PER_DEG_LAT) / GRID_CELL_M);
  const cy = Math.floor((lat * M_PER_DEG_LAT) / GRID_CELL_M);
  const rings = Math.ceil(maxM / GRID_CELL_M);
  let best = -1;
  let bestD = Infinity;
  for (let ix = cx - rings; ix <= cx + rings; ix++) {
    for (let iy = cy - rings; iy <= cy + rings; iy++) {
      const cell = g.grid.get(cellKey(ix, iy));
      if (!cell) continue;
      for (const node of cell) {
        const d = haversineMeters(lat, lon, g.lat[node]!, g.lon[node]!);
        if (d < bestD) {
          bestD = d;
          best = node;
        }
      }
    }
  }
  return best >= 0 && bestD <= maxM ? { node: best, distM: bestD } : null;
}

/** A binary min-heap of (distance, node) pairs held in parallel arrays. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, val: number): void {
    let i = this.keys.length;
    this.keys.push(key);
    this.vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.vals[i] = this.vals[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }
  // Writes the minimum into `out` so the Dijkstra loop does not allocate per pop.
  popInto(out: { key: number; val: number }): void {
    out.key = this.keys[0]!;
    out.val = this.vals[0]!;
    const key = this.keys.pop()!;
    const val = this.vals.pop()!;
    const n = this.keys.length;
    if (n === 0) return;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && this.keys[c + 1]! < this.keys[c]!) c++;
      if (this.keys[c]! >= key) break;
      this.keys[i] = this.keys[c]!;
      this.vals[i] = this.vals[c]!;
      i = c;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }
}

/** Reusable Dijkstra workspace: resets only the nodes it touched. */
export class BoundedDijkstra {
  private readonly dist: Float64Array;
  private touched: number[] = [];
  constructor(private readonly g: WalkGraph) {
    this.dist = new Float64Array(g.nodeCount).fill(Infinity);
  }

  /** Calls visit(node, distance) for every node within maxM of start along the graph. */
  run(start: number, maxM: number, visit: (node: number, distM: number) => void): void {
    for (const t of this.touched) this.dist[t] = Infinity;
    this.touched = [start];
    const { offsets, adj, weights } = this.g;
    const heap = new MinHeap();
    const top = { key: 0, val: 0 };
    this.dist[start] = 0;
    heap.push(0, start);
    while (heap.size > 0) {
      heap.popInto(top);
      const u = top.val;
      if (top.key > this.dist[u]!) continue;
      visit(u, top.key);
      for (let k = offsets[u]!; k < offsets[u + 1]!; k++) {
        const v = adj[k]!;
        const nd = top.key + weights[k]!;
        if (nd <= maxM && nd < this.dist[v]!) {
          if (this.dist[v] === Infinity) this.touched.push(v);
          this.dist[v] = nd;
          heap.push(nd, v);
        }
      }
    }
  }
}

export interface PoiPoint {
  readonly id: number;
  readonly lon: number;
  readonly lat: number;
}

/** POIs snapped to graph nodes: nodes' POI lists in CSR form. Unsnappable POIs are dropped. */
export interface SnappedPois {
  readonly offsets: Int32Array;
  readonly poiIds: Float64Array;
  readonly snapM: Float32Array;
  readonly snapped: number;
  readonly skipped: number;
}

export function snapPois(g: WalkGraph, pois: readonly PoiPoint[], maxSnapM: number): SnappedPois {
  const nodeOf = new Int32Array(pois.length).fill(-1);
  const snapOf = new Float32Array(pois.length);
  const counts = new Int32Array(g.nodeCount + 1);
  let snapped = 0;
  for (let i = 0; i < pois.length; i++) {
    const p = pois[i]!;
    const s = snapToNode(g, p.lon, p.lat, maxSnapM);
    if (!s) continue;
    nodeOf[i] = s.node;
    snapOf[i] = s.distM;
    counts[s.node + 1]!++;
    snapped++;
  }
  for (let i = 0; i < g.nodeCount; i++) counts[i + 1]! += counts[i]!;
  const fill = counts.slice(0, g.nodeCount);
  const poiIds = new Float64Array(snapped);
  const snapM = new Float32Array(snapped);
  for (let i = 0; i < pois.length; i++) {
    const node = nodeOf[i]!;
    if (node < 0) continue;
    const slot = fill[node]!++;
    poiIds[slot] = pois[i]!.id;
    snapM[slot] = snapOf[i]!;
  }
  return { offsets: counts, poiIds, snapM, snapped, skipped: pois.length - snapped };
}

/**
 * Ids of the POIs reachable on foot from a point within radiusM in total: the
 * walk from the point to its street node, along streets, and from the street to
 * the POI all count.
 */
export function walkCatchment(
  g: WalkGraph,
  dijkstra: BoundedDijkstra,
  pois: SnappedPois,
  lon: number,
  lat: number,
  radiusM: number,
  maxSnapM: number,
): number[] | null {
  const start = snapToNode(g, lon, lat, maxSnapM);
  if (!start) return null;
  const budget = radiusM - start.distM;
  const out: number[] = [];
  if (budget < 0) return out;
  dijkstra.run(start.node, budget, (node, d) => {
    for (let k = pois.offsets[node]!; k < pois.offsets[node + 1]!; k++) {
      if (d + pois.snapM[k]! <= budget) out.push(pois.poiIds[k]!);
    }
  });
  return out;
}

export interface OverpassWayElement {
  readonly type: string;
  readonly id: number;
  readonly nodes?: readonly number[];
  readonly geometry?: readonly (WalkPoint | null)[];
}

export function addOverpassElements(
  builder: WalkGraphBuilder,
  elements: readonly OverpassWayElement[],
): void {
  for (const el of elements) {
    if (el.type !== "way" || !el.nodes || !el.geometry) continue;
    if (el.nodes.length !== el.geometry.length) continue;
    builder.addWay(el.id, el.nodes, el.geometry);
  }
}
