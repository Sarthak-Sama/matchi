import { wilsonInterval, type Interval } from "../../lib/stats.js";
import type { JudgeScores } from "./judge.js";
import type { Persona } from "./definitions.js";
import { GENERIC_CHECKS } from "./generic-checks.js";
import type { CheckResult, Transcript } from "./transcript.js";

interface ExpectedScore {
  passed: number;
  total: number;
}

export interface PersonaRun {
  persona: string;
  run: number;
  pass: boolean;
  expected: ExpectedScore;
  checks: CheckResult[];
  transcript: Transcript;
  /** Rubric scores of each reply, when --judge was given and the judge answered. */
  judge?: JudgeScores[];
}

export interface PersonaSummary {
  persona: string;
  runs: number;
  passes: number;
  /** Wilson 95% interval on passes / runs. */
  interval: Interval;
  expectedPassed: number;
  expectedTotal: number;
}

export const runChecks = (t: Transcript, persona: Persona): CheckResult[] => [
  ...GENERIC_CHECKS.map((c) => c(t)),
  ...persona.checks.map((c) => c(t)),
];

export const personaPasses = (results: readonly CheckResult[]): boolean =>
  results.every((r) => r.status !== "fail" || r.severity === "expected");

/** The heuristic checks, scored apart from the pass/fail verdict; n/a checks are not counted. */
export function expectedScore(results: readonly CheckResult[]): ExpectedScore {
  const scored = results.filter((r) => r.severity === "expected" && r.status !== "n/a");
  return { passed: scored.filter((r) => r.status === "pass").length, total: scored.length };
}

export function summarisePersona(persona: string, runs: readonly PersonaRun[]): PersonaSummary {
  const passes = runs.filter((r) => r.pass).length;
  return {
    persona,
    runs: runs.length,
    passes,
    interval: wilsonInterval(passes, runs.length),
    expectedPassed: runs.reduce((n, r) => n + r.expected.passed, 0),
    expectedTotal: runs.reduce((n, r) => n + r.expected.total, 0),
  };
}

const percent = (x: number): string => `${Math.round(x * 100)}%`;

export const formatSummary = (s: PersonaSummary): string =>
  `${s.persona}: ${s.passes}/${s.runs} passed (${percent(s.passes / s.runs)}), 95% interval ${percent(s.interval.low)} to ${percent(s.interval.high)}; expected checks ${s.expectedPassed}/${s.expectedTotal}`;

function reportTag(r: CheckResult): string {
  if (r.status === "pass") return "ok";
  if (r.status === "n/a") return "n/a";
  return r.severity === "must" ? "FAIL" : "warn";
}

export function formatReport(persona: Persona, results: readonly CheckResult[]): string {
  const lines = [`${personaPasses(results) ? "PASS" : "FAIL"}  ${persona.title} (${persona.id})`];
  for (const r of results) lines.push(`  [${reportTag(r)}] ${r.name}: ${r.detail}`);
  return lines.join("\n");
}
