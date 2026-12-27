import { fileURLToPath } from "node:url";

import {
  buildCatalog,
  createEngine,
  placeStationsOf,
  type AreaFeatures,
  type ComputeAnchorTimes,
  type HomeRanked,
  type ModelParams,
  type Profile,
  type TransitGraphs,
} from "@tokyo/shared";
import { stationPlaces, type CatalogRows, type HuntPlan } from "@tokyo/shared/server";
import type { Pool } from "pg";

import { loadStyleSpace, tasteSpaceOf } from "./understand/style-space.js";

export interface Ranking {
  roomIds: string[];
  compared: number;
  picks: HomeRanked[];
  list: HomeRanked[];
  // Why there is no ranking, when there is none.
  problem: string | null;
}

const SEED = 1;
const PICKS = 3;
const ROWS = 60;

// The worker may not depend on the API; a static import would leave this package's root. The built
// worker needs the built API beside it.
export function apiModule<Module>(name: string): Promise<Module> {
  const file = import.meta.url.endsWith(".js") ? `dist/${name}.js` : `src/${name}.ts`;
  const path = fileURLToPath(new URL(`../../api/${file}`, import.meta.url));
  return import(path) as Promise<Module>;
}

async function loadAreas(pool: Pool) {
  const [features, anchors, transit] = await Promise.all([
    apiModule<{
      loadFeatureStore(pool: Pool): Promise<{ areas: AreaFeatures[]; params: ModelParams }>;
    }>("agent/feature-store"),
    apiModule<{
      createComputeAnchorTimes(deps: { pool: Pool; graphs: TransitGraphs }): ComputeAnchorTimes;
    }>("agent/anchor-times"),
    apiModule<{ reloadGraph(pool: Pool): Promise<TransitGraphs> }>("domain/transit/loader"),
  ]);
  const { areas, params } = await features.loadFeatureStore(pool);
  const graphs = await transit.reloadGraph(pool);
  return { areas, params, computeTimes: anchors.createComputeAnchorTimes({ pool, graphs }) };
}

// One way, door to door: the walk to whichever of the home's own stations is quickest, then the train.
function minutesByHouse(rows: CatalogRows, houseIds: readonly string[], plan: HuntPlan, i: number) {
  const times = plan.minutes[i];
  const access = new Map(rows.houses.map((house) => [house.houseId, house.access]));
  return Float32Array.from(houseIds, (id) => {
    const ways = (access.get(id) ?? []).map(
      ({ stationGroupId, walkMinutes }) => (times?.[stationGroupId] ?? NaN) + walkMinutes,
    );
    const known = ways.filter(Number.isFinite);
    return known.length > 0 ? Math.min(...known) : NaN;
  });
}

// The anchors in the profile must stand in the same order as those in the plan's brief.
export function createRanker(pool: Pool, asked: Profile) {
  let areas: ReturnType<typeof loadAreas> | null = null;
  return async (rows: CatalogRows, plan: HuntPlan): Promise<Ranking> => {
    const nothing = (problem: string): Ranking => ({
      roomIds: rows.rooms.filter((room) => room.status === "open").map((room) => room.roomId),
      compared: rows.rooms.filter((room) => room.twinOf === null).length,
      picks: [],
      list: [],
      problem,
    });
    if (rows.rooms.length === 0) return nothing("No homes are stored");
    const store = await (areas ??= loadAreas(pool));
    const profile: Profile = {
      ...asked,
      anchors: asked.anchors.flatMap((anchor, i) => {
        const stationId = plan.stationIds[i];
        return stationId ? [{ ...anchor, stationId }] : [];
      }),
    };
    const { times } = await store.computeTimes(profile.anchors, store.areas);
    try {
      const catalog = buildCatalog({
        ...rows,
        localityIds: store.areas.map((area) => area.locality_id),
      });
      const engine = createEngine(store.areas, store.params, SEED);
      engine.setProfile(profile, times);
      const space = await loadStyleSpace(pool);
      engine.setTasteSpace(space && tasteSpaceOf(space));
      engine.setMode("homes");
      const minutes = Object.fromEntries(
        asked.anchors.flatMap((anchor, i) =>
          plan.stationIds[i] ? [[anchor.id, minutesByHouse(rows, catalog.houseIds, plan, i)]] : [],
        ),
      );
      const places = profile.home?.places ?? [];
      const placeStations =
        places.length > 0 ? placeStationsOf(places, await stationPlaces(pool)) : {};
      const session = engine.homes({
        parts: [{ catalog, minutes }],
        now: Date.now(),
        placeStations,
      });
      const picks = session.recommend(PICKS);
      const list = session.list({ sort: "best", only: [], from: 0, count: ROWS });
      return {
        roomIds: list.rows.map((home) => home.roomId),
        compared: rows.rooms.filter((room) => room.twinOf === null).length,
        picks: picks.shortlist,
        list: list.rows,
        problem: null,
      };
    } catch (error) {
      if (error instanceof Error && /not built yet/i.test(error.message)) {
        return nothing("Home ranking is not built yet");
      }
      throw error;
    }
  };
}
