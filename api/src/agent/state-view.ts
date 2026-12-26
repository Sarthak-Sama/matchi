import type { AgentStateView, Engine, LoggedEvidence, Recommendation } from "@tokyo/shared";

export function recommendOrNull(engine: Engine, k?: number): Recommendation | null {
  try {
    return engine.recommend(k);
  } catch {
    return null;
  }
}

export function buildView(engine: Engine, k?: number): AgentStateView {
  const snapshot = engine.snapshot();
  const recommendation = recommendOrNull(engine, k);
  return {
    mode: snapshot.mode,
    homes: null,
    profile: snapshot.profile,
    evidence: snapshot.evidence as LoggedEvidence[],
    belief: engine.beliefSummary(),
    recommendation,
    riskYen: recommendation?.riskYen ?? null,
    excluded: recommendation?.excluded ?? null,
  };
}
