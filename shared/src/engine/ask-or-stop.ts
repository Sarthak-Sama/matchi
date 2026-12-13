import { preMoveEss } from "./belief.js";
import type { bestQuestion } from "./questions.js";
import type {
  AreaContext,
  Belief,
  NextQuestion,
  ProfileResult,
  RecommendOptions,
  Recommendation,
} from "./types.js";

export interface AskOrStopInputs {
  belief: Belief;
  ctx: AreaContext;
  options: RecommendOptions;
  missingFacts: ProfileResult["missing"];
  best: ReturnType<typeof bestQuestion>;
  orderedAreas: readonly number[];
  pickCount: number;
  riskYen: number;
}

type StopDecision = Pick<Recommendation, "shouldStop" | "stopReason">;

const KEEP_ASKING: StopDecision = { shouldStop: false, stopReason: null };

function decideStop(inputs: AskOrStopInputs): StopDecision {
  const { best, options, ctx } = inputs;
  const { defaults } = options;
  if (inputs.missingFacts.length > 0 || options.conflict) return KEEP_ASKING;
  const riskLow = inputs.pickCount > 0 && inputs.riskYen < defaults.stopRiskShare * ctx.scale;
  if (options.questionsAsked >= defaults.maxQuestions) {
    return { shouldStop: true, stopReason: riskLow ? "risk_below_threshold" : "question_limit" };
  }
  const nothingWorthAsking =
    (best === null || best.evoiYen < defaults.minEvoiShare * ctx.scale) &&
    preMoveEss(inputs.belief) >= defaults.essFloor;
  if (nothingWorthAsking) return { shouldStop: true, stopReason: "nothing_left_to_learn" };
  if (best === null) {
    return { shouldStop: true, stopReason: riskLow ? "risk_below_threshold" : null };
  }
  return KEEP_ASKING;
}

function chooseNextQuestion(inputs: AskOrStopInputs, shouldStop: boolean): NextQuestion | null {
  const { options, missingFacts, best, ctx } = inputs;
  if (options.conflict) return { kind: "clarify_conflict", ...options.conflict };
  if (missingFacts.length > 0) return { kind: "profile_fact", missing: missingFacts[0]! };
  if (shouldStop || !best) return null;
  if (options.questionsAsked === 0) {
    const set = inputs.orderedAreas.map((a) => ctx.areas[a]!.locality_id);
    return { kind: "pick_from_shortlist", set };
  }
  return best.question;
}

export function askOrStop(
  inputs: AskOrStopInputs,
): Pick<Recommendation, "shouldStop" | "stopReason" | "nextQuestion"> {
  const { shouldStop, stopReason } = decideStop(inputs);
  return { shouldStop, stopReason, nextQuestion: chooseNextQuestion(inputs, shouldStop) };
}
