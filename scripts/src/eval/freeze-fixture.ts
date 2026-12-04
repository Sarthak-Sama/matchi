// Freezes a small, real extract of the LOCAL database for the engine's golden
// test (shared/src/engine/golden.test.ts): 80 localities sampled
// deterministically across wards, the model params the engine reads, and
// one-way minutes from two central anchors. The test then runs on real data
// shapes (missing values, odd rents) without a database.
//
// Usage (from the repo root, never through a script that loads .env):
//   DATABASE_URL=<local tokyo db> npx tsx scripts/src/eval/freeze-fixture.ts
// Re-freezing changes the golden expectations: review them before committing.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createRng } from '@tokyo/shared';
import type { AreaFeatures, ModelParams } from '@tokyo/shared';

import { DEFAULT_ANCHOR_STATIONS, realDataset } from './simulate.js';

const OUT = fileURLToPath(new URL('../../../shared/src/engine/fixtures/real-80.json', import.meta.url));
const SAMPLE = 80;
const SEED = 20260117;
/** Ids of the two anchors in the fixture's `times`. */
const ANCHOR_IDS = ['shinjuku', 'tokyo'] as const;

/** Rounds floats to keep the file small: 5 decimals for coordinates, 4 for shares, 1 once a value passes 100. */
function round(value: unknown, key = ''): unknown {
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return value;
    if (key === 'lat' || key === 'lon') return Math.round(value * 1e5) / 1e5;
    return Math.abs(value) >= 100 ? Math.round(value * 10) / 10 : Math.round(value * 1e4) / 1e4;
  }
  if (Array.isArray(value)) return value.map((v) => round(v, key));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, round(v, k)]));
  return value;
}

/** Round-robin over wards (seeded shuffle inside each), so every ward is represented before any is repeated. */
export function sampleAcrossWards(candidates: readonly number[], areas: readonly AreaFeatures[], n: number, seed: number): number[] {
  const rng = createRng(seed);
  const byWard = new Map<string, number[]>();
  for (const i of candidates) byWard.set(areas[i]!.ward_code, [...(byWard.get(areas[i]!.ward_code) ?? []), i]);
  const queues = [...byWard.keys()].sort().map((ward) => {
    const queue = byWard.get(ward)!.sort((a, b) => areas[a]!.locality_id.localeCompare(areas[b]!.locality_id));
    for (let i = queue.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [queue[i], queue[j]] = [queue[j]!, queue[i]!];
    }
    return queue;
  });
  const picked: number[] = [];
  while (picked.length < n && queues.some((q) => q.length > 0)) {
    for (const q of queues) if (q.length > 0 && picked.length < n) picked.push(q.pop()!);
  }
  return picked.sort((a, b) => areas[a]!.locality_id.localeCompare(areas[b]!.locality_id));
}

async function main(): Promise<void> {
  const data = await realDataset(DEFAULT_ANCHOR_STATIONS.slice(0, ANCHOR_IDS.length));
  try {
    const minutes = data.scenarios.map((s) => Array.from(s.anchorTimes['work']!));
    // Only areas both anchors reach: a fixture needs a time vector without holes.
    const reachable = data.areas.map((_, i) => i).filter((i) => minutes.every((m) => Number.isFinite(m[i])));
    const picked = sampleAcrossWards(reachable, data.areas, SAMPLE, SEED);
    const areas = picked.map((i) => data.areas[i]!);
    const wards = new Set(areas.map((a) => a.ward_code));
    const spread = data.params.rentSpreadByWard;
    const params: ModelParams = {
      ...data.params,
      ...(spread ? { rentSpreadByWard: Object.fromEntries(Object.entries(spread).filter(([w]) => wards.has(w))) } : {}),
    };
    const fixture = {
      kind: 'matchi-real-fixture',
      note: 'Frozen from the local database by scripts/src/eval/freeze-fixture.ts. Real locality data; regenerate only on purpose, then review golden.test.ts.',
      seed: SEED,
      anchors: Object.fromEntries(ANCHOR_IDS.map((id, k) => [id, data.scenarios[k]!.label])),
      params: round(params),
      areas: round(areas),
      times: Object.fromEntries(ANCHOR_IDS.map((id, k) => [id, picked.map((i) => Math.round(minutes[k]![i]! * 10) / 10)])),
    };
    writeFileSync(OUT, JSON.stringify(fixture) + '\n');
    console.log(`Wrote ${OUT}: ${areas.length} areas across ${wards.size} wards, ${Math.round(JSON.stringify(fixture).length / 1024)} KB`);
  } finally {
    await data.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
