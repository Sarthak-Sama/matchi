import { haversineMeters } from "@tokyo/shared";
import { describe, expect, it } from "vitest";

import { BoundedDijkstra, snapPois, walkCatchment, WalkGraphBuilder } from "./graph.js";

// Local metres to degrees around central Tokyo.
const LAT0 = 35.68;
const LON0 = 139.76;
const lat = (northM: number) => LAT0 + northM / 111_195;
const lon = (eastM: number) => LON0 + eastM / (111_195 * Math.cos((LAT0 * Math.PI) / 180));

function way(points: readonly (readonly [number, number])[], ids: readonly number[]) {
  return {
    nodes: ids,
    points: points.map(([east, north]) => ({ lat: lat(north), lon: lon(east) })),
  };
}

describe("walkCatchment", () => {
  // A river runs between x = 100 and x = 200. Home (0, 0) and the shop at
  // (300, 0) are 300 m apart in a straight line, but the only bridge is 450 m
  // south, so the walk is 450 + 300 + 450 = 1,200 m.
  const river = [
    way(
      [
        [0, 0],
        [0, -450],
        [300, -450],
        [300, 0],
      ],
      [1, 2, 3, 4],
    ),
  ];

  function catchmentFrom(ways: ReturnType<typeof way>[]) {
    const builder = new WalkGraphBuilder();
    ways.forEach((w, i) => builder.addWay(i + 1, w.nodes, w.points));
    const g = builder.build(1);
    const pois = [
      { id: 10, lon: lon(0), lat: lat(20) }, // by home
      { id: 11, lon: lon(300), lat: lat(10) }, // across the river
    ];
    const snapped = snapPois(g, pois, 100);
    return walkCatchment(g, new BoundedDijkstra(g), snapped, lon(0), lat(0), 800, 100);
  }

  it("does not reach a place 300 m away in a line but 1.2 km by the network", () => {
    expect(haversineMeters(lat(0), lon(0), lat(0), lon(300))).toBeCloseTo(300, 0);
    expect(catchmentFrom(river)).toEqual([10]);
  });

  it("reaches it once a bridge joins the two banks", () => {
    const bridge = way(
      [
        [0, 0],
        [150, 0],
        [300, 0],
      ],
      [1, 5, 4],
    );
    expect(catchmentFrom([...river, bridge])?.sort()).toEqual([10, 11]);
  });
});
