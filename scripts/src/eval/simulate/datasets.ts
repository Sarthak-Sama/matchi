import { createRng, SYNTHETIC_PARAMS, syntheticAreas, syntheticProfile, syntheticTimes } from '@tokyo/shared';
import type { AnchorTimes, AreaFeatures, ModelParams, Profile } from '@tokyo/shared';

import { repoPath } from '../repo.js';

export interface Scenario {
  /** Anchor name for the report. */
  label: string;
  anchorTimes: AnchorTimes;
}

export interface Dataset {
  label: 'synthetic' | 'local-database';
  areas: AreaFeatures[];
  params: ModelParams;
  profile: Profile;
  scenarios: Scenario[];
  anchorDescription: string;
  /** Releases the database pool; a no-op for synthetic data. */
  close: () => Promise<void>;
}

/** Real-data anchors: Shinjuku, Tokyo and Shibuya station groups in the local database (central interchanges). */
export const DEFAULT_ANCHOR_STATIONS = ['mlit-新宿-35.690-139.700', 'mlit-東京-35.681-139.767', 'mlit-渋谷-35.659-139.702'];

const SYNTHETIC_ANCHORS = 3;

/**
 * The raw synthetic fixtures have one area that is best for about 94% of hidden
 * people (checked: 187 of 200), so regret is trivially near zero. For the
 * no-DB run we therefore impose an urban/quiet trade-off on top of the fixtures:
 * each area gets a seeded "urbanity" z in [0, 1]; rent, shops, bars and road
 * exposure rise with z, residential calm and green space fall with z.
 * Still synthetic: it only gives the engine something to learn.
 */
export function withUrbanTradeoff(areas: readonly AreaFeatures[], seed = 5): AreaFeatures[] {
  const rng = createRng(seed);
  return areas.map((a) => {
    const z = rng.next();
    const scale = (n: number, lo: number, span: number): number => Math.round(n * (lo + span * z));
    return {
      ...a,
      rent_per_sqm_yen: 2000 + 3500 * z,
      supermarket_count: scale(a.supermarket_count, 0.4, 1.2),
      restaurant_count: scale(a.restaurant_count, 0.2, 1.6),
      cafe_count: scale(a.cafe_count, 0.2, 1.6),
      convenience_count: scale(a.convenience_count, 0.3, 1.4),
      cuisine_variety_count: scale(a.cuisine_variety_count, 0.2, 1.6),
      late_night_count: scale(a.late_night_count, 0.1, 1.8),
      bar_count: scale(a.bar_count ?? 0, 0.1, 1.8),
      green_space_share: a.green_space_share * (1.4 - 1.2 * z),
      residential_zoning_share: Math.max(0, Math.min(1, 1 - 0.9 * z)),
      road_rail_exposure_share: 0.1 + 0.7 * z,
    };
  });
}

export function syntheticDataset(): Dataset {
  const areas = withUrbanTradeoff(syntheticAreas(150));
  return {
    label: 'synthetic',
    areas,
    // The fixtures pin the evidence noise shares; leaving them out makes the engine use its own fallbacks, which is what CI should measure.
    params: { ...SYNTHETIC_PARAMS, betaShare: undefined, tauShare: undefined },
    profile: syntheticProfile({ commuteCap: { value: 60, firm: true } }),
    scenarios: Array.from({ length: SYNTHETIC_ANCHORS }, (_, i) => ({
      label: `synthetic anchor ${i + 1}`,
      anchorTimes: syntheticTimes(areas, 'work', 11 + i),
    })),
    anchorDescription: `${SYNTHETIC_ANCHORS} synthetic anchors, one-way minutes 10 to 70; synthetic fixtures with an imposed urban/quiet trade-off`,
    close: async () => {},
  };
}

/** Refuses anything that is not a local Postgres. The URL is never printed. */
export function assertLocalDatabaseUrl(url: string | undefined): string {
  if (!url) throw new Error('DATABASE_URL is not set. Real-data mode needs the LOCAL tokyo database (see .env.example); or pass --synthetic.');
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) || /neon/i.test(url)) {
    throw new Error('Refusing to run: DATABASE_URL does not point at a local Postgres');
  }
  return url;
}

/** The local database's localities with transit times from the API's own graph to each anchor station. */
export async function realDataset(anchorStations: readonly string[]): Promise<Dataset> {
  const url = assertLocalDatabaseUrl(process.env['DATABASE_URL']);
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: url });
  const [{ loadFeatureStore }, { createComputeAnchorTimes }, { loadRailEdges }, { buildGraphs }] = await Promise.all([
    import(/* @vite-ignore */ repoPath('api/src/agent/feature-store.ts')),
    import(/* @vite-ignore */ repoPath('api/src/agent/anchor-times.ts')),
    import(/* @vite-ignore */ repoPath('api/src/domain/transit/loader.ts')),
    import(/* @vite-ignore */ repoPath('api/src/domain/transit/graph.ts')),
  ]);
  const store = (await loadFeatureStore(pool)) as { areas: AreaFeatures[]; params: ModelParams };
  const graphs = buildGraphs(await loadRailEdges(pool));
  const compute = createComputeAnchorTimes({ pool, graphs }) as (
    anchors: Profile['anchors'],
    areas: readonly AreaFeatures[],
  ) => Promise<{ times: AnchorTimes; refused: { anchorId: string; message: string }[] }>;
  const anchorAt = (stationId: string): Profile['anchors'][number] => ({ id: 'work', label: 'Fixed central anchor', stationId, tripsPerWeek: 5, period: 'peak' });
  const scenarios: Scenario[] = [];
  for (const stationId of anchorStations) {
    const { times, refused } = await compute([anchorAt(stationId)], store.areas);
    if (refused.length > 0) throw new Error(`Anchor refused: ${refused[0]!.message}`);
    scenarios.push({ label: stationId, anchorTimes: times });
  }
  return {
    label: 'local-database',
    areas: store.areas,
    params: store.params,
    profile: {
      anchors: [anchorAt(anchorStations[0]!)],
      layout: '1K',
      // 95% of areas' 1K rents fall under it, as 100,000 yen did before rents were calibrated to market.
      budget: { value: 180000, firm: false },
      commuteCap: { value: 60, firm: true },
      enoughMultipliers: {},
    },
    scenarios,
    anchorDescription: `station groups ${anchorStations.join(', ')}, peak, 5 trips per week, one-way minutes from the API's own transit graph`,
    close: () => pool.end(),
  };
}
