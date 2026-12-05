// Latency and token budgets for a persona run, from client timing and the server's turn records.
import { mean, percentile } from '../../lib/stats.js';
import type { TurnRecordPayload } from './turn-records.js';

export const DEFAULT_MAX_P95_MS = 30_000;
// Measured on 11 personas x 5 repeats against the local API: 18.8k to 27.2k mean tokens per turn. The gate sits above that.
export const DEFAULT_MAX_TOKENS_PER_TURN = 35_000;

export interface Spread {
  p50: number;
  p95: number;
}
export interface PerfSummary {
  /** Wall time of each turn request as the runner saw it. */
  clientMs: (Spread & { turns: number }) | null;
  /** Sum of the model calls' time per turn, from the server's turn records. */
  modelMs: Spread | null;
  /** Prompt plus completion tokens per turn that reported usage. */
  tokensPerTurn: { mean: number; p95: number; turns: number } | null;
}
export interface PerfBudgets {
  maxP95Ms: number;
  maxTokensPerTurn: number;
}

const spreadOf = (values: readonly number[]): Spread | null =>
  values.length === 0 ? null : { p50: percentile(values, 0.5), p95: percentile(values, 0.95) };

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Null when no model call in the turn reported usage. */
function tokensOfTurn(record: TurnRecordPayload): number | null {
  const counts: number[] = [];
  for (const call of record.modelCalls) {
    if (call.promptTokens !== null && call.completionTokens !== null) counts.push(call.promptTokens + call.completionTokens);
  }
  return counts.length === 0 ? null : sum(counts);
}

/** Replayed or failed-before-model turns have no model calls and are left out of the model figures. */
export function summarisePerf(clientMs: readonly number[], records: readonly TurnRecordPayload[]): PerfSummary {
  const called = records.filter((r) => r.modelCalls.length > 0);
  const tokens = called.map(tokensOfTurn).filter((t) => t !== null);
  const client = spreadOf(clientMs);
  return {
    clientMs: client && { ...client, turns: clientMs.length },
    modelMs: spreadOf(called.map((r) => sum(r.modelCalls.map((c) => c.ms)))),
    tokensPerTurn: tokens.length === 0 ? null : { mean: mean(tokens), p95: percentile(tokens, 0.95), turns: tokens.length },
  };
}

/** The budgets the run broke. A figure that was not measured (no database, no usage chunk) cannot break one. */
export function perfFailures(perf: PerfSummary, budgets: PerfBudgets): string[] {
  const failures: string[] = [];
  if (perf.clientMs && perf.clientMs.p95 > budgets.maxP95Ms) failures.push(`p95 turn time ${Math.round(perf.clientMs.p95)} ms is over ${budgets.maxP95Ms} ms`);
  if (perf.tokensPerTurn && perf.tokensPerTurn.mean > budgets.maxTokensPerTurn) {
    failures.push(`mean ${Math.round(perf.tokensPerTurn.mean)} tokens per turn is over ${budgets.maxTokensPerTurn}`);
  }
  return failures;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

export function formatPerf(perf: PerfSummary): string {
  const parts = [
    perf.clientMs ? `turn time p50 ${seconds(perf.clientMs.p50)}, p95 ${seconds(perf.clientMs.p95)} over ${perf.clientMs.turns} turns` : 'turn time n/a',
    perf.modelMs ? `model time p50 ${seconds(perf.modelMs.p50)}, p95 ${seconds(perf.modelMs.p95)}` : 'model time n/a (no turn records)',
    perf.tokensPerTurn ? `tokens per turn mean ${Math.round(perf.tokensPerTurn.mean)}, p95 ${Math.round(perf.tokensPerTurn.p95)}` : 'tokens n/a',
  ];
  return parts.join('; ');
}
