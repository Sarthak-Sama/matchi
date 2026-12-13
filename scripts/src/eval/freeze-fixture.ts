import { writeFileSync } from "node:fs";

import { createRng } from "@tokyo/shared";
import type { AreaFeatures, ModelParams } from "@tokyo/shared";

import { runIfMain } from "../lib/cli.js";
import { repoPath } from "./repo.js";
import { DEFAULT_ANCHOR_STATIONS, realDataset } from "./simulate/datasets.js";

const OUT = repoPath("shared/src/engine/fixtures/real-80.json");
const SAMPLE = 80;
const SEED = 20260117;
const ANCHOR_IDS = ["shinjuku", "tokyo"] as const;

function round(value: unknown, key = ""): unknown {
  if (typeof value === "number") {
    if (Number.isInteger(value)) return value;
    if (key === "lat" || key === "lon") return Math.round(value * 1e5) / 1e5;
    return Math.abs(value) >= 100 ? Math.round(value * 10) / 10 : Math.round(value * 1e4) / 1e4;
  }
  if (Array.isArray(value)) return value.map((v) => round(v, key));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, round(v, k)]));
  return value;
}

export function sampleAcrossWards(
  candidates: readonly number[],
  areas: readonly AreaFeatures[],
  n: number,
  seed: number,
): number[] {
  const rng = createRng(seed);
  const byWard = new Map<string, number[]>();
  for (const i of candidates)
    byWard.set(areas[i]!.ward_code, [...(byWard.get(areas[i]!.ward_code) ?? []), i]);
  const queues = [...byWard.keys()].sort().map((ward) => {
    const queue = byWard
      .get(ward)!
      .sort((a, b) => areas[a]!.locality_id.localeCompare(areas[b]!.locality_id));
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

function restrictToWards(params: ModelParams, wards: ReadonlySet<string>): ModelParams {
  const { rentSpreadByWard } = params;
  if (!rentSpreadByWard) return params;
  return {
    ...params,
    rentSpreadByWard: Object.fromEntries(
      Object.entries(rentSpreadByWard).filter(([ward]) => wards.has(ward)),
    ),
  };
}

async function main(): Promise<void> {
  const data = await realDataset(DEFAULT_ANCHOR_STATIONS.slice(0, ANCHOR_IDS.length));
  try {
    const minutes = data.scenarios.map((s) => Array.from(s.anchorTimes["work"]!));
    const reachableFromEveryAnchor = data.areas
      .map((_, i) => i)
      .filter((i) => minutes.every((m) => Number.isFinite(m[i])));
    const picked = sampleAcrossWards(reachableFromEveryAnchor, data.areas, SAMPLE, SEED);
    const areas = picked.map((i) => data.areas[i]!);
    const wards = new Set(areas.map((a) => a.ward_code));
    const params = restrictToWards(data.params, wards);
    const fixture = {
      kind: "matchi-real-fixture",
      note: "Frozen from the local database by scripts/src/eval/freeze-fixture.ts. Real locality data; regenerate only on purpose, then review golden.test.ts.",
      seed: SEED,
      anchors: Object.fromEntries(ANCHOR_IDS.map((id, k) => [id, data.scenarios[k]!.label])),
      params: round(params),
      areas: round(areas),
      times: Object.fromEntries(
        ANCHOR_IDS.map((id, k) => [id, picked.map((i) => Math.round(minutes[k]![i]! * 10) / 10)]),
      ),
    };
    writeFileSync(OUT, JSON.stringify(fixture) + "\n");
    console.log(
      `Wrote ${OUT}: ${areas.length} areas across ${wards.size} wards, ${Math.round(JSON.stringify(fixture).length / 1024)} KB`,
    );
  } finally {
    await data.close();
  }
}

runIfMain(import.meta.url, main, "message-only");
