import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { PoolClient } from "pg";

import { CATCHMENT_RADIUS_M, WALK_DETOUR_FACTOR } from "@tokyo/shared";

import { inChunks } from "../lib/chunks.js";
import {
  addOverpassElements,
  BoundedDijkstra,
  snapPois,
  walkCatchment,
  WALK_DIR,
  WalkGraphBuilder,
} from "../walk-network/graph.js";
import type { OverpassWayElement, WalkGraph } from "../walk-network/graph.js";

// A POI or sample point further than this from any street is not counted.
export const MAX_SNAP_M = 100;
const SAMPLES_PER_INSERT = 500;

// 800 m crow-flies is about 1,040 m of walking, so the walk budget is the radius times the detour factor.
export const WALK_CATCHMENT_M = CATCHMENT_RADIUS_M * WALK_DETOUR_FACTOR;

export async function loadWalkGraph(dir: string = WALK_DIR): Promise<WalkGraph | null> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.startsWith("tile-") && f.endsWith(".json")).sort();
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return null;
    throw err;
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
 * For every locality sample point, stores the ids of the POIs reachable within the catchment
 * radius along pedestrian streets. The amenity query in derive/localities reads them, and falls
 * back to a straight circle for samples the network cannot serve.
 */
export async function runWalkCatchments(client: PoolClient): Promise<void> {
  await client.query("DELETE FROM locality_sample_walk");
  const graph = await loadWalkGraph();
  if (!graph) {
    console.warn(
      "derive/localities: no walking network in data/raw/osm-walk (run `pnpm walk:download`). " +
        "Amenity counts use straight 800 m circles.",
    );
    return;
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

  // The link rows reference these marks, so they go in first.
  await client.query(
    `INSERT INTO locality_sample_walk (locality_id, sample_number)
     SELECT * FROM unnest($1::text[], $2::smallint[])`,
    [served.map((r) => r.locality), served.map((r) => r.sample)],
  );

  let poiLinks = 0;
  await inChunks(served, SAMPLES_PER_INSERT, async (chunk) => {
    const links = chunk.flatMap((r) =>
      r.ids.map((poi) => ({ locality: r.locality, sample: r.sample, poi })),
    );
    poiLinks += links.length;
    await client.query(
      `INSERT INTO locality_sample_walk_pois (locality_id, sample_number, poi_id)
       SELECT * FROM unnest($1::text[], $2::smallint[], $3::bigint[])`,
      [links.map((l) => l.locality), links.map((l) => l.sample), links.map((l) => l.poi)],
    );
  });

  console.log(
    `derive/localities: walk catchments: ${String(served.length)}/${String(samples.length)} samples, ` +
      `${String(poiLinks)} poi links, graph ${String(graph.nodeCount)} nodes / ${String(graph.edgeCount)} edges, ` +
      `${String(snapped.skipped)} pois >${String(MAX_SNAP_M)} m from a street`,
  );
}
