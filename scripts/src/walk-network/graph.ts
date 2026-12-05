// A walking graph and bounded shortest-path catchments (finding D13). Straight
// 800 m circles overcount across rivers, rail lines and expressways, because a
// person cannot walk through them. Here an amenity counts only when it can be
// reached by walking at most the same 800 m along streets.

const EARTH_RADIUS_M = 6_371_008.8;
const M_PER_DEG_LAT = 111_195;

export interface WalkWay {
  readonly nodes: readonly number[];
  readonly lat: readonly number[];
  readonly lon: readonly number[];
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
  /** Nodes that snapping may use: those in a component of at least minComponentNodes. */
  readonly usable: Uint8Array;
  readonly grid: Map<number, number[]>;
  readonly cosLat: number;
}

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

const GRID_CELL_M = 100;

function cellKey(ix: number, iy: number): number {
  return ix * 1_000_003 + iy;
}

export interface BuildOptions {
  /** Components smaller than this are never snapped to (parking lots, private loops). */
  readonly minComponentNodes?: number;
}

/** Streaming builder: add tiles of ways one at a time, so no more than one tile is held as JSON. */
export class WalkGraphBuilder {
  private readonly ids = new Map<number, number>();
  private readonly seenWays = new Set<number>();
  private readonly lats: number[] = [];
  private readonly lons: number[] = [];
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly len: number[] = [];

  addWay(wayId: number, way: WalkWay): void {
    if (this.seenWays.has(wayId)) return;
    this.seenWays.add(wayId);
    let prev = -1;
    for (let i = 0; i < way.nodes.length; i++) {
      const osmId = way.nodes[i];
      const lat = way.lat[i];
      const lon = way.lon[i];
      if (osmId === undefined || lat === undefined || lon === undefined || Number.isNaN(lat)) {
        prev = -1;
        continue;
      }
      let idx = this.ids.get(osmId);
      if (idx === undefined) {
        idx = this.lats.length;
        this.ids.set(osmId, idx);
        this.lats.push(lat);
        this.lons.push(lon);
      }
      if (prev >= 0 && prev !== idx) {
        const d = haversineM(this.lats[prev]!, this.lons[prev]!, lat, lon);
        this.from.push(prev);
        this.to.push(idx);
        this.len.push(d);
      }
      prev = idx;
    }
  }

  build(options: BuildOptions = {}): WalkGraph {
    const minComponent = options.minComponentNodes ?? 100;
    const n = this.lats.length;
    const m = this.from.length;
    const degree = new Int32Array(n + 1);
    for (let e = 0; e < m; e++) {
      degree[this.from[e]! + 1]!++;
      degree[this.to[e]! + 1]!++;
    }
    for (let i = 0; i < n; i++) degree[i + 1]! += degree[i]!;
    const offsets = degree;
    const fill = offsets.slice(0, n);
    const adj = new Int32Array(2 * m);
    const weights = new Float32Array(2 * m);
    for (let e = 0; e < m; e++) {
      const a = this.from[e]!;
      const b = this.to[e]!;
      const w = this.len[e]!;
      adj[fill[a]!] = b;
      weights[fill[a]!++] = w;
      adj[fill[b]!] = a;
      weights[fill[b]!++] = w;
    }
    const lat = Float64Array.from(this.lats);
    const lon = Float64Array.from(this.lons);

    // Connected components by iterative flood fill.
    const component = new Int32Array(n).fill(-1);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let s = 0; s < n; s++) {
      if (component[s]! >= 0) continue;
      const id = sizes.length;
      let size = 0;
      component[s] = id;
      stack.push(s);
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
    const usable = new Uint8Array(n);
    for (let i = 0; i < n; i++) usable[i] = sizes[component[i]!]! >= minComponent ? 1 : 0;

    const meanLat = n > 0 ? lat.reduce((a, b) => a + b, 0) / n : 35.68;
    const cosLat = Math.cos((meanLat * Math.PI) / 180);
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (!usable[i]) continue;
      const key = cellKey(
        Math.floor((lon[i]! * cosLat * M_PER_DEG_LAT) / GRID_CELL_M),
        Math.floor((lat[i]! * M_PER_DEG_LAT) / GRID_CELL_M),
      );
      const cell = grid.get(key);
      if (cell) cell.push(i);
      else grid.set(key, [i]);
    }
    return { nodeCount: n, edgeCount: m, lat, lon, offsets, adj, weights, usable, grid, cosLat };
  }
}

export interface Snap {
  readonly node: number;
  readonly distM: number;
}

/** Nearest usable node within maxM, or null. */
export function snapToNode(
  g: WalkGraph,
  lon: number,
  lat: number,
  maxM: number,
): Snap | null {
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
        const d = haversineM(lat, lon, g.lat[node]!, g.lon[node]!);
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

export interface Poi {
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

export function snapPois(g: WalkGraph, pois: readonly Poi[], maxSnapM: number): SnappedPois {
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
  readonly geometry?: readonly ({ lat: number; lon: number } | null)[];
}

export function addOverpassElements(
  builder: WalkGraphBuilder,
  elements: readonly OverpassWayElement[],
): void {
  for (const el of elements) {
    if (el.type !== "way" || !el.nodes || !el.geometry) continue;
    if (el.nodes.length !== el.geometry.length) continue;
    const lat: number[] = [];
    const lon: number[] = [];
    for (const pt of el.geometry) {
      lat.push(pt?.lat ?? Number.NaN);
      lon.push(pt?.lon ?? Number.NaN);
    }
    // A null point (outside the query area) is NaN and breaks the line there.
    builder.addWay(el.id, {
      nodes: el.nodes,
      lat,
      lon,
    });
  }
}
