import { bootstrapMeans, interval95, mean, type Interval } from "../../lib/stats.js";
import type { RunSample, SimulationResult } from "./simulation.js";

/** One row of the agent-vs-form table: mean regret with bootstrap 95% intervals, and the paired gap (form minus agent). */
export interface ComparisonRow {
  questions: number;
  agent: { meanYen: number; ci: Interval };
  form: { meanYen: number; ci: Interval };
  /** Positive when the agent has less regret than the form. */
  gap: { meanYen: number; ci: Interval };
}

export interface Pooled extends RunSample {
  people: number;
}

export function pool(results: readonly SimulationResult[]): Pooled {
  const maxQ = results[0]!.maxQuestions;
  const stopReasons: Record<string, number> = {};
  for (const r of results)
    for (const [k, v] of Object.entries(r.stopReasons)) stopReasons[k] = (stopReasons[k] ?? 0) + v;
  return {
    people: results.reduce((s, r) => s + r.formRegret.length, 0),
    agentRegret: Array.from({ length: maxQ + 1 }, (_, q) =>
      results.flatMap((r) => r.agentRegret[q]!),
    ),
    formRegret: results.flatMap((r) => r.formRegret),
    informationShare: Array.from({ length: maxQ + 1 }, (_, q) =>
      results.flatMap((r) => r.informationShare[q]!),
    ),
    calibration: results.flatMap((r) => r.calibration),
    questionsAsked: results.flatMap((r) => r.questionsAsked),
    stopReasons,
  };
}

export function compare(pooled: Pooled, seed: number): ComparisonRow[] {
  const columns = [...pooled.agentRegret, pooled.formRegret];
  const formColumn = columns.length - 1;
  const resamples = bootstrapMeans(columns, seed);
  const spread = (value: (means: number[]) => number): Interval => interval95(resamples.map(value));
  return pooled.agentRegret.map((agent, q) => ({
    questions: q,
    agent: { meanYen: mean(agent), ci: spread((m) => m[q]!) },
    form: { meanYen: mean(pooled.formRegret), ci: spread((m) => m[formColumn]!) },
    gap: {
      meanYen: mean(pooled.formRegret) - mean(agent),
      ci: spread((m) => m[formColumn]! - m[q]!),
    },
  }));
}
