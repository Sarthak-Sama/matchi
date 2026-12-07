// Times the engine on the LOCAL real data: setProfile, observe like_area as the log grows to 8 items,
// recommend, relax and whyNot.
//   DATABASE_URL=postgresql://tokyo:tokyo@localhost:5432/tokyo pnpm tsx scripts/src/eval/bench-engine.ts
import { createEngine, DEFAULTS } from "@tokyo/shared";

import { runIfMain } from "../lib/cli.js";
import { DEFAULT_ANCHOR_STATIONS, realDataset } from "./simulate/dataset.js";

const ms = (start: bigint): number => Number(process.hrtime.bigint() - start) / 1e6;

function time<T>(fn: () => T): { value: T; ms: number } {
  const start = process.hrtime.bigint();
  const value = fn();
  return { value, ms: ms(start) };
}

async function main(): Promise<void> {
  const data = await realDataset(DEFAULT_ANCHOR_STATIONS.slice(0, 1));
  try {
    const engine = createEngine(data.areas, data.params, 12345);
    const set = time(() =>
      engine.setProfile(
        { ...data.profile, budget: { value: 90000, firm: true } },
        data.scenarios[0]!.anchorTimes,
      ),
    );
    const first = engine.recommend(DEFAULTS.shortlistSize);
    const ids = data.areas.filter((_, i) => i % 97 === 0).map((a) => a.locality_id);
    const observeMs: number[] = [];
    for (const id of ids.slice(0, 8)) {
      observeMs.push(
        time(() =>
          engine.observe({ type: "like_area", area: id, strength: "normal", source: "tap" }),
        ).ms,
      );
    }
    const rec = time(() => engine.recommend(DEFAULTS.shortlistSize));
    const relax = time(() => engine.relax());
    const whyNot = time(() => engine.whyNot(data.areas[0]!.locality_id));
    console.log(
      JSON.stringify(
        {
          areas: data.areas.length,
          setProfileMs: Math.round(set.ms),
          firstShortlist: first.shortlist.map((s) => s.localityId).slice(0, 3),
          observeLikeAreaMs: observeMs.map(Math.round),
          recommendMs: Math.round(rec.ms),
          relaxMs: Math.round(relax.ms),
          whyNotMs: Math.round(whyNot.ms),
        },
        null,
        1,
      ),
    );
  } finally {
    await data.close();
  }
}

runIfMain(import.meta.url, main);
