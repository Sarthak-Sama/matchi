// The tracked persona baseline (scripts/src/eval/personas-baseline.json) and the diff against it.
import { wilsonInterval } from "../stats.js";
import type { RunInfo } from "./run-info.js";

/** Null counts: the persona is listed but no real run has been recorded for it yet. */
export interface BaselineEntry {
  passes: number | null;
  runs: number | null;
}
export interface Baseline {
  version: 1;
  recordedAt: string | null;
  gitSha: string | null;
  model: string | null;
  personas: Record<string, BaselineEntry>;
}
interface Counted {
  persona: string;
  passes: number;
  runs: number;
}

export const emptyBaseline = (ids: readonly string[]): Baseline => ({
  version: 1,
  recordedAt: null,
  gitSha: null,
  model: null,
  personas: Object.fromEntries(ids.map((id) => [id, { passes: null, runs: null }])),
});

/** The run's counts replace those of the personas it ran; the rest keep theirs. */
export function updateBaseline(
  previous: Baseline,
  info: RunInfo,
  startedAt: Date,
  summaries: readonly Counted[],
): Baseline {
  const personas = { ...previous.personas };
  for (const s of summaries) personas[s.persona] = { passes: s.passes, runs: s.runs };
  return {
    version: 1,
    recordedAt: startedAt.toISOString(),
    gitSha: info.gitSha,
    model: info.model,
    personas,
  };
}

export type Change = "new" | "better" | "worse" | "same";
export interface DiffLine {
  persona: string;
  before: string;
  after: string;
  change: Change;
}

const label = (e: BaselineEntry | undefined): string =>
  e === undefined || e.passes === null || e.runs === null ? "none" : `${e.passes}/${e.runs}`;

/** Worse only when the whole 95% interval is below the old rate: five repeats are noisy. */
function changeSince(was: number, passes: number, runs: number): Change {
  if (wilsonInterval(passes, runs).high < was) return "worse";
  return passes / runs > was ? "better" : "same";
}

export function diffBaseline(baseline: Baseline, summaries: readonly Counted[]): DiffLine[] {
  return summaries.map((s) => {
    const before = baseline.personas[s.persona];
    const after = `${s.passes}/${s.runs}`;
    if (
      before === undefined ||
      before.passes === null ||
      before.runs === null ||
      before.runs === 0
    ) {
      return { persona: s.persona, before: label(before), after, change: "new" };
    }
    const change = changeSince(before.passes / before.runs, s.passes, s.runs);
    return { persona: s.persona, before: label(before), after, change };
  });
}

export const formatDiff = (lines: readonly DiffLine[]): string =>
  [
    "Against the baseline:",
    ...lines.map(
      (l) =>
        `  ${l.persona}: ${l.before} -> ${l.after} (${l.change === "new" ? "no baseline yet" : l.change})`,
    ),
  ].join("\n");
