import type { AgentStateView, Engine, LoggedEvidence, Recommendation } from "@tokyo/shared";

/** The engine's recommendation, or null when it cannot make one yet (it throws, e.g. profile too incomplete). */
export function recommendOrNull(engine: Engine, k?: number): Recommendation | null {
  try {
    return engine.recommend(k);
  } catch {
    return null;
  }
}

/** Built from the engine alone; nothing derived is stored. */
export function buildView(engine: Engine, k?: number): AgentStateView {
  const snapshot = engine.snapshot();
  const recommendation = recommendOrNull(engine, k);
  return {
    profile: snapshot.profile,
    evidence: snapshot.evidence as LoggedEvidence[],
    belief: engine.beliefSummary(),
    recommendation,
    riskYen: recommendation?.riskYen ?? null,
    excluded: recommendation?.excluded ?? null,
  };
}
