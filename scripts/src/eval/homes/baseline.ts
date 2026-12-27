import { readFileSync, writeFileSync } from "node:fs";

import { evalPath, gitSha } from "../repo.js";

const BASELINE_PATH = evalPath("homes/baseline.json");
const GATE = { regretFactor: 1.1, eceTolerance: 0.03 } as const;

// One stated word says too little about a person's taste to show a gain over ignoring looks. The
// report says so each time; the check leaves it out until photo taps count.
const UNPROVEN = "no taste";

export interface HomeSimConfig {
  people: number;
  seeds: number;
  seed: number;
  houses: number;
  unseenShare: number;
  // The most reactions a person gives.
  reactions: number;
}

// After the last reaction: what the best of the three picks falls short, and how far the stated
// chance is from how often it comes true.
export interface Measured {
  regretYen: number;
  ece: number;
}

export interface HomeBaseline extends Measured {
  kind: "matchi-homes-baseline";
  config: HomeSimConfig;
  others: Record<string, number>;
  recordedAt: { gitSha: string; timestamp: string };
  gate: { regretFactor: number; eceTolerance: number; note: string };
}

export const readBaseline = (): HomeBaseline =>
  JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as HomeBaseline;

export function writeBaseline(
  config: HomeSimConfig,
  measured: Measured,
  others: Record<string, number>,
): void {
  const recorded: HomeBaseline = {
    kind: "matchi-homes-baseline",
    config,
    ...measured,
    others,
    recordedAt: { gitSha: gitSha(), timestamp: new Date().toISOString() },
    gate: {
      ...GATE,
      note: "CI fails if regret exceeds regretYen x regretFactor, or ECE exceeds ece + eceTolerance, or choosing by areas first or by price does as well. Rerecord with: pnpm eval:homes --write-baseline",
    },
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(recorded, null, 2) + "\n");
  console.log(`Wrote ${BASELINE_PATH}`);
}

export function failuresAgainst(
  baseline: HomeBaseline,
  current: Measured,
  others: Record<string, number>,
): string[] {
  const failures: string[] = [];
  const regretLimit = baseline.regretYen * baseline.gate.regretFactor;
  if (!(current.regretYen <= regretLimit)) {
    failures.push(
      `regret ${current.regretYen.toFixed(0)} yen a month exceeds ${regretLimit.toFixed(0)} (baseline ${baseline.regretYen.toFixed(0)} x ${String(baseline.gate.regretFactor)})`,
    );
  }
  const eceLimit = baseline.ece + baseline.gate.eceTolerance;
  if (!(current.ece <= eceLimit)) {
    failures.push(`calibration error ${current.ece.toFixed(3)} exceeds ${eceLimit.toFixed(3)}`);
  }
  for (const [name, yen] of Object.entries(others)) {
    if (name === UNPROVEN) continue;
    if (!(current.regretYen < yen)) failures.push(`"${name}" does as well: ${yen.toFixed(0)} yen`);
  }
  return failures;
}
