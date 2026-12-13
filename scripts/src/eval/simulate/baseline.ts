import { readFileSync, writeFileSync } from "node:fs";

import { catalogHash, evalPath, gitSha } from "../repo.js";
import type { Dataset } from "./datasets.js";
import { yen } from "./report.js";
import type { SimConfig } from "./simulation.js";

const BASELINE_PATH = evalPath("baseline.json");

const GATE = { regretFactor: 1.1, eceTolerance: 0.03 } as const;

export interface SimInfo {
  gitSha: string;
  dataRelease: string;
  timestamp: string;
  data: Dataset["label"];
  forced: boolean;
}

function catalogHashOrUnknown(): string {
  try {
    return catalogHash();
  } catch {
    return "unknown";
  }
}

export function collectSimInfo(data: Dataset["label"], forced: boolean): SimInfo {
  return {
    gitSha: gitSha(),
    dataRelease: catalogHashOrUnknown(),
    timestamp: new Date().toISOString(),
    data,
    forced,
  };
}

export interface SimBaseline {
  kind: "matchi-eval-baseline";
  data: "synthetic";
  config: SimConfig;
  meanRegretAtLastQuestionYen: number;
  ece: number;
  formMeanRegretYen: number;
  info?: SimInfo;
  gate: { regretFactor: number; eceTolerance: number; note: string };
}

interface Measured {
  meanRegretAtLastQuestionYen: number;
  ece: number;
}

export const readBaseline = (): SimBaseline =>
  JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as SimBaseline;

export function writeBaseline(
  config: SimConfig,
  measured: Measured,
  formMeanRegretYen: number,
  info: SimInfo,
): void {
  const recorded: SimBaseline = {
    kind: "matchi-eval-baseline",
    data: "synthetic",
    config,
    ...measured,
    formMeanRegretYen,
    info,
    gate: {
      ...GATE,
      note: "CI fails if mean regret after the last question exceeds meanRegretAtLastQuestionYen x regretFactor, or ECE exceeds ece + eceTolerance (absolute). Rerecord with: pnpm eval:sim --synthetic --write-baseline",
    },
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(recorded, null, 2) + "\n");
  console.log(`Wrote ${BASELINE_PATH}`);
}

export function checkAgainstBaseline(
  current: Measured,
  baseline: SimBaseline,
): { ok: boolean; failures: string[] } {
  const failures: string[] = [];
  const regretLimit = baseline.meanRegretAtLastQuestionYen * baseline.gate.regretFactor;
  if (!(current.meanRegretAtLastQuestionYen <= regretLimit)) {
    failures.push(
      `mean regret after the last question ${yen(current.meanRegretAtLastQuestionYen)} yen/mo exceeds ${yen(regretLimit)} (baseline ${yen(baseline.meanRegretAtLastQuestionYen)} x ${baseline.gate.regretFactor})`,
    );
  }
  const eceLimit = baseline.ece + baseline.gate.eceTolerance;
  if (!(current.ece <= eceLimit)) {
    failures.push(
      `ECE ${current.ece.toFixed(4)} exceeds ${eceLimit.toFixed(4)} (baseline ${baseline.ece.toFixed(4)} + ${baseline.gate.eceTolerance})`,
    );
  }
  return { ok: failures.length === 0, failures };
}
