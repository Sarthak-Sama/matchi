import { readFileSync, writeFileSync } from "node:fs";

import { evalPath, gitSha } from "../repo.js";

const BASELINE_PATH = evalPath("homes/baseline.json");
const GATE = { regretFactor: 1.1, eceTolerance: 0.03 } as const;

export interface HomeSimConfig {
  people: number;
  seeds: number;
  seed: number;
  // Of each city's people, how many go on to react to homes.
  reacting: number;
  houses: number;
  unseenShare: number;
  // The most reactions a person gives.
  reactions: number;
  // Photos each person taps, out of twelve, and how unsure a quick look is.
  taps: number;
  glanceSd: number;
}

// What the best of the three picks falls short: for everyone's first answer, and after the last
// reaction. The first has six times the people, so it is the steadier of the two.
export interface Shortfall {
  firstYen: number;
  regretYen: number;
}

export interface Measured extends Shortfall {
  // How far the stated chance is from how often it comes true.
  ece: number;
  // How many more photos out of 100 they'd like less than the first ten homes, once we know their
  // taste: the low end of the 90% interval. In yen it takes about 1,500 people to see.
  tasteGainLow: number;
}

export interface HomeBaseline extends Measured {
  kind: "matchi-homes-baseline";
  config: HomeSimConfig;
  others: Record<string, Shortfall>;
  recordedAt: { gitSha: string; timestamp: string };
  gate: { regretFactor: number; eceTolerance: number; note: string };
}

export const readBaseline = (): HomeBaseline =>
  JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as HomeBaseline;

export function writeBaseline(
  config: HomeSimConfig,
  measured: Measured,
  others: Record<string, Shortfall>,
): void {
  const recorded: HomeBaseline = {
    kind: "matchi-homes-baseline",
    config,
    ...measured,
    others,
    recordedAt: { gitSha: gitSha(), timestamp: new Date().toISOString() },
    gate: {
      ...GATE,
      note: "CI fails if regret exceeds regretYen x regretFactor, or ECE exceeds ece + eceTolerance, or choosing by areas first or by price does as well, or knowing a person's taste stops helping. Rerecord with: pnpm eval:homes --write-baseline",
    },
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(recorded, null, 2) + "\n");
  console.log(`Wrote ${BASELINE_PATH}`);
}

export function failuresAgainst(
  baseline: HomeBaseline,
  current: Measured,
  others: Record<string, Shortfall>,
): string[] {
  const failures: string[] = [];
  const steps = [
    ["the first answer", "firstYen"],
    ["the last reaction", "regretYen"],
  ] as const;
  for (const [when, key] of steps) {
    const limit = baseline[key] * baseline.gate.regretFactor;
    if (current[key] <= limit) continue;
    failures.push(
      `regret at ${when}, ${current[key].toFixed(0)} yen a month, exceeds ${limit.toFixed(0)} (baseline ${baseline[key].toFixed(0)} x ${String(baseline.gate.regretFactor)})`,
    );
  }
  const eceLimit = baseline.ece + baseline.gate.eceTolerance;
  if (!(current.ece <= eceLimit)) {
    failures.push(`calibration error ${current.ece.toFixed(3)} exceeds ${eceLimit.toFixed(3)}`);
  }
  if (!(current.tasteGainLow > 0)) {
    failures.push("knowing their taste no longer finds homes whose looks they like better");
  }
  for (const [name, yen] of Object.entries(others)) {
    for (const [when, key] of steps) {
      if (current[key] < yen[key]) continue;
      failures.push(`"${name}" does as well at ${when}: ${yen[key].toFixed(0)} yen`);
    }
  }
  return failures;
}
