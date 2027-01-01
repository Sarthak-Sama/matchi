import type {
  AgentStateView,
  Engine,
  HomesView,
  LoggedEvidence,
  Recommendation,
} from "@tokyo/shared";

import type { HomesService } from "../homes/service.js";
import type { ContextInput } from "./prompt.js";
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

// What the model is told at the start of a turn.
export async function buildContextView(
  session: AgentSession,
  homes: HomesService | undefined,
  onError?: (err: unknown) => void,
): Promise<ContextInput["view"]> {
  const { mode, profile, evidence } = session.engine.snapshot();
  if (homes === undefined || mode !== "homes") return buildSessionView(session, homes, onError);
  const talk = { mode, profile, evidence: evidence as LoggedEvidence[] };
  try {
    return { ...talk, homesShown: await homes.shown(session) };
  } catch (err) {
    onError?.(err);
    return { ...talk, homesShown: null };
  }
}

export const pickIds = (homes: HomesView): string[] =>
  homes.recommendation.shortlist.map((home) => home.houseId);

// The list can move on after a message: homes are added, or a button changes the brief.
function withPicksTold(homes: HomesView, told: readonly string[] | undefined): HomesView {
  const now = pickIds(homes);
  if (!told || (told.length === now.length && told.every((id, i) => id === now[i]))) return homes;
  return { ...homes, picksTold: [...told] };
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
    return { ...view, homes: withPicksTold(await open.view(), session.told) };
  } catch (err) {
    onError?.(err);
    return view;
  }
}
