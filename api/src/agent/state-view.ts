import type { AgentStateView, Engine, LoggedEvidence, Recommendation } from "@tokyo/shared";

import type { HomesService } from "../homes/service.js";
import type { AgentSession } from "./session.js";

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

// The view with the homes in it. If home search fails, everything about areas still arrives.
export async function buildSessionView(
  session: AgentSession,
  homes: HomesService | undefined,
  onError?: (err: unknown) => void,
  k?: number,
): Promise<AgentStateView> {
  const view = buildView(session.engine, k);
  if (homes === undefined) return { ...view, mode: "areas" };
  if (view.mode !== "homes") return view;
  try {
    const open = await homes.open(session);
    return { ...view, homes: await open.view() };
  } catch (err) {
    onError?.(err);
    return view;
  }
}
