import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { CATCHMENT_RADIUS_M, WALK_DETOUR_FACTOR } from "@tokyo/shared";

import {
  addOverpassElements,
  BoundedDijkstra,
  snapPois,
  walkCatchment,
  WalkGraphBuilder,
} from "../walk-network/graph.js";
import type { OverpassWayElement, WalkGraph } from "../walk-network/graph.js";
import { WALK_DIR } from "../walk-network/download.js";

// A POI further than this from any street is not counted (it cannot be
// walked to by a known route). The same limit applies to a sample point.
export const MAX_SNAP_M = 100;
const INSERT_CHUNK = 20_000;

// The circle is 800 m as the crow flies, which is about 1,040 m of walking at
// the detour factor the station walks already use. Walking exactly 800 m along
// streets would shrink every count by about 45% (measured: ratio 0.55 across
// categories) and drag every fixed sufficiency target with it, so the walk
// budget is the circle's radius times the detour factor. What then differs from
// the circle is the barriers, not a rescaling.
export const WALK_CATCHMENT_M = CATCHMENT_RADIUS_M * WALK_DETOUR_FACTOR;

export interface WalkCatchmentResult {
  readonly method: "network" | "circle";
  readonly samples: number;
  readonly networkSamples: number;
  readonly poiLinks: number;
  readonly skippedPois: number;
  readonly graphNodes: number;
  readonly graphEdges: number;
}

export async function loadWalkGraph(dir: string = WALK_DIR): Promise<WalkGraph | null> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.startsWith("tile-") && f.endsWith(".json")).sort();
  } catch {
    return null;
  }
  if (files.length === 0) return null;
  const builder = new WalkGraphBuilder();
  for (const file of files) {
    const parsed = JSON.parse(await readFile(path.join(dir, file), "utf8")) as {
      elements?: OverpassWayElement[];
    };
    addOverpassElements(builder, parsed.elements ?? []);
  }
  return builder.build();
}

/**
 * Walking-network catchments (D13). For every locality sample point, finds the
 * POIs reachable within the catchment radius along pedestrian streets and stores
 * their ids. The amenity query in derive/localities reads them instead of a
 * straight circle. Samples the network cannot serve (no street within 100 m, or
 * no downloaded network) have no rows, and the query falls back to the circle
 * for exactly those.
 */
export async function runWalkCatchments(client: PoolClient): Promise<WalkCatchmentResult> {
  await client.query("DELETE FROM locality_sample_walk");
  const graph = await loadWalkGraph();
  const empty: WalkCatchmentResult = {
    method: "circle",
    samples: 0,
    networkSamples: 0,
    poiLinks: 0,
    skippedPois: 0,
    graphNodes: 0,
    graphEdges: 0,
  };
  if (!graph) {
    console.warn(
      "derive/localities: no walking network in data/raw/osm-walk (run `pnpm walk:download`). " +
        "Amenity counts use straight 800 m circles.",
    );
    return empty;
  }

  const { rows: poiRows } = await client.query<{ id: string; lon: number; lat: number }>(
    "SELECT id::text, ST_X(point) AS lon, ST_Y(point) AS lat FROM pois",
  );
  const pois = poiRows.map((r) => ({ id: Number(r.id), lon: r.lon, lat: r.lat }));
  const snapped = snapPois(graph, pois, MAX_SNAP_M);

  const { rows: samples } = await client.query<{
    locality_id: string;
    sample_number: number;
    lon: number;
    lat: number;
  }>(
    "SELECT locality_id, sample_number, ST_X(point) AS lon, ST_Y(point) AS lat FROM locality_samples",
  );

  const dijkstra = new BoundedDijkstra(graph);
  const served: { locality: string; sample: number; ids: number[] }[] = [];
  for (const s of samples) {
    const ids = walkCatchment(graph, dijkstra, snapped, s.lon, s.lat, WALK_CATCHMENT_M, MAX_SNAP_M);
    if (ids) served.push({ locality: s.locality_id, sample: s.sample_number, ids });
  }
  // Marks first: the link rows reference them.
  await client.query(
    `INSERT INTO locality_sample_walk (locality_id, sample_number)
     SELECT * FROM unnest($1::text[], $2::smallint[])`,
    [served.map((r) => r.locality), served.map((r) => r.sample)],
  );

  let poiLinks = 0;
  let linkLocality: string[] = [];
  let linkSample: number[] = [];
  let linkPoi: number[] = [];
  const flushLinks = async (): Promise<void> => {
    if (linkPoi.length === 0) return;
    await client.query(
      `INSERT INTO locality_sample_walk_pois (locality_id, sample_number, poi_id)
       SELECT * FROM unnest($1::text[], $2::smallint[], $3::bigint[])`,
      [linkLocality, linkSample, linkPoi],
    );
    linkLocality = [];
    linkSample = [];
    linkPoi = [];
  };
  for (const r of served) {
    for (const id of r.ids) {
      linkLocality.push(r.locality);
      linkSample.push(r.sample);
      linkPoi.push(id);
      poiLinks++;
      if (linkPoi.length >= INSERT_CHUNK) await flushLinks();
    }
  }
  await flushLinks();

  return {
    method: served.length > 0 ? "network" : "circle",
    samples: samples.length,
    networkSamples: served.length,
    poiLinks,
    skippedPois: snapped.skipped,
    graphNodes: graph.nodeCount,
    graphEdges: graph.edgeCount,
  };
}
