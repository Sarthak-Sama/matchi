import type { RunInfo } from "./run-info.js";
import { wilsonInterval } from "../../lib/stats.js";

export interface BaselineEntry {
  passes: number | null;
  runs: number | null;
}
export interface PersonaBaseline {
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

export const emptyBaseline = (ids: readonly string[]): PersonaBaseline => ({
  version: 1,
  recordedAt: null,
  gitSha: null,
  model: null,
  personas: Object.fromEntries(ids.map((id) => [id, { passes: null, runs: null }])),
});

export function updateBaseline(
  previous: PersonaBaseline,
  info: RunInfo,
  startedAt: Date,
  summaries: readonly Counted[],
): PersonaBaseline {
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

function classify(passes: number, runs: number, was: number): Change {
  if (wilsonInterval(passes, runs).high < was) return "worse";
  return passes / runs > was ? "better" : "same";
}

function hasBaseline(entry: BaselineEntry | undefined): entry is BaselineEntry & {
  passes: number;
  runs: number;
} {
  return entry !== undefined && entry.passes !== null && entry.runs !== null && entry.runs !== 0;
}

export function diffBaseline(baseline: PersonaBaseline, summaries: readonly Counted[]): DiffLine[] {
  return summaries.map((s) => {
    const before = baseline.personas[s.persona];
    const after = `${s.passes}/${s.runs}`;
    if (!hasBaseline(before))
      return { persona: s.persona, before: label(before), after, change: "new" };
    const change = classify(s.passes, s.runs, before.passes / before.runs);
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
