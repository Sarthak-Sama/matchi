// One run of the simulation: hidden people fill the fixed form and are interviewed by the engine, and the true regret of each pick is recorded.
import { buildAreaContext, createEngine, createRng, noisyUtilities } from "@tokyo/shared";
import type {
  AnchorTimes,
  AreaContext,
  AreaFeatures,
  Engine,
  Evidence,
  ModelParams,
  NextQuestion,
  Profile,
  Recommendation,
  Rng,
} from "@tokyo/shared";

import { mean, quantile } from "../../lib/stats.js";
import type { CalibrationSample } from "./calibration.js";
import { createFormPreferences, formCandidates, formTopPick, type FormScoring } from "./form.js";
import {
  acceptsTradeoff,
  asBelief,
  chooseProbit,
  generateUsers,
  type HiddenUser,
} from "./users.js";

export const SHORTLIST_K = 5;

/** The hidden people for one run, given the engine's scale and the hidden seed. */
export type MakeUsers = (scale: number, seed: number) => HiddenUser[];

/** What one simulated person leaves behind: the evidence log, the last shortlist and the area they choose from it. */
export interface SimulatedSession {
  person: number;
  evidence: Evidence[];
  shortlist: string[];
  /** Chosen by the hidden person among the shortlist (probit choice), from a stream the interview does not use. */
  finalPick: string;
}

export interface SimulationInput {
  areas: readonly AreaFeatures[];
  params: ModelParams;
  anchorTimes: AnchorTimes;
  profile: Profile;
  people: number;
  questions: number;
  seed: number;
  /** Ignore the engine's stop rule and ask until `questions` (or until it has no question left). */
  noStop?: boolean;
  /** Replaces generateUsers, for people drawn from somewhere else (the engine's own prior, say). */
  makeUsers?: MakeUsers;
  /** Called with what each finished interview left behind, to build labelled sessions. */
  collect?: (session: SimulatedSession) => void;
}

/** What a whole run covers: `people` per seed and anchor, over `seeds` seeds starting at `seed`. */
export interface SimConfig {
  people: number;
  seeds: number;
  questions: number;
  seed: number;
}

export interface RegretRow {
  questions: number;
  /** People with a defined regret at this step. */
  n: number;
  medianYen: number;
  p90Yen: number;
  meanYen: number;
}

/** What one run (one seed, one anchor) measured, per person. */
export interface RunSample {
  /** Agent regret by number of questions answered: [q][person]. */
  agentRegret: number[][];
  /** The form's regret for the same people. */
  formRegret: number[];
  /** The engine's informationShare of the recommendation by number of questions answered: [q][person]. */
  informationShare: number[][];
  calibration: CalibrationSample[];
  questionsAsked: number[];
  /** How each interview ended: the engine's stop reason at the last recommendation. */
  stopReasons: Record<string, number>;
}

export interface SimulationResult extends RunSample {
  rows: RegretRow[];
  maxQuestions: number;
  areas: number;
  feasibleAreas: number;
  scaleYen: number;
  /** People excluded because no feasible area exists for them or the form had nothing to show (should be 0). */
  skippedPeople: number;
  /** Times a person's interview ended early (the engine had no question left) and kept their last regret. */
  carriedForward: number;
  /** Observations the engine rejected (should be 0). */
  observeErrors: number;
}

export function regretRows(regretByStep: readonly (readonly number[])[]): RegretRow[] {
  return regretByStep.map((values, questions) => ({
    questions,
    n: values.length,
    medianYen: quantile(values, 0.5),
    p90Yen: quantile(values, 0.9),
    meanYen: mean(values),
  }));
}

/** Hours of travel a month that `minutes` one way saves at `tripsPerWeek` round trips (the engine's own formula). */
const monthlyHours = (minutes: number, tripsPerWeek: number): number =>
  (52 / 12) * tripsPerWeek * ((2 * minutes) / 60);

interface InterviewEnv {
  ctx: AreaContext;
  profile: Profile;
  /** The person's true value of each area, by area index. */
  value: (a: number) => number;
  user: HiddenUser;
  rng: Rng;
  engine: Engine;
}

/** How far a logged answer is from the hidden truth, in yen; 0 for evidence that names no areas. */
function disagreement(e: Evidence, worth: (id: string) => number): number {
  switch (e.type) {
    case "pick_from_set":
      return Math.max(...e.set.map(worth)) - worth(e.chosen);
    case "prefer_area":
      return worth(e.b) - worth(e.a);
    default:
      return 0;
  }
}

/** The hidden person's answer to the question the engine asked; null when it is not one a person answers (profile facts). */
function answerQuestion(q: NextQuestion, env: InterviewEnv): Evidence | null {
  const { ctx, value, rng } = env;
  const worth = (id: string): number => value(ctx.index.get(id)!);
  const tap = { strength: "normal", source: "tap" } as const;
  switch (q.kind) {
    case "pick_from_shortlist":
      return {
        ...tap,
        type: "pick_from_set",
        set: q.set,
        chosen: q.set[chooseProbit(q.set.map(worth), ctx.scale, rng)]!,
      };
    case "pair": {
      const [a, b] =
        chooseProbit([worth(q.a), worth(q.b)], ctx.scale, rng) === 0 ? [q.a, q.b] : [q.b, q.a];
      return { ...tap, type: "prefer_area", a, b };
    }
    case "time_tradeoff": {
      const trips = env.profile.anchors[0]!.tripsPerWeek;
      return {
        ...tap,
        type: "time_tradeoff",
        yen: q.yen,
        minutes: q.minutes,
        accept: acceptsTradeoff(env.user, q.yen, monthlyHours(q.minutes, trips), ctx.scale, rng),
      };
    }
    case "clarify_conflict": {
      // The person resolves it by their own truth: the answer that disagrees most is kept, but only as weak evidence.
      const items = env.engine
        .snapshot()
        .evidence.filter((e) => e.id === q.itemId || e.id === q.conflictsWith);
      const worst = items.sort((x, y) => disagreement(y, worth) - disagreement(x, worth))[0];
      if (worst?.id === undefined) return null;
      env.engine.removeEvidence(worst.id);
      const weakened: Evidence = { ...worst, strength: "weak" };
      delete (weakened as { id?: string }).id;
      return weakened;
    }
    case "profile_fact":
      return null;
  }
}

/** The answer to the engine's next question; null when the interview is over: the stop rule, no question left, or one nobody answers. */
function nextEvidence(rec: Recommendation, env: InterviewEnv, noStop: boolean): Evidence | null {
  if (rec.shouldStop && !noStop) return null;
  if (rec.nextQuestion === null) return null;
  return answerQuestion(rec.nextQuestion, env);
}

interface Interview {
  regrets: number[];
  shares: number[];
  judged: CalibrationSample[];
  stopReason: string;
  /** Questions left unasked when the interview ended early. */
  carried: number;
  observeErrors: number;
  shortlist: Recommendation["shortlist"];
}

/** Resets the engine to the prior, then asks questions until the stop rule, `maxQ` answers or no question is left. Null when it never produced a pick. */
function interviewPerson(
  env: InterviewEnv,
  best: number,
  maxQ: number,
  noStop: boolean,
): Interview | null {
  const { engine, ctx, value } = env;
  // The same engine object keeps its feasible set and utility matrix.
  for (const e of engine.snapshot().evidence) if (e.id) engine.removeEvidence(e.id);

  const regrets: number[] = [];
  const shares: number[] = [];
  const judged: CalibrationSample[] = [];
  let rec: Recommendation | undefined;
  let carried = 0;
  let observeErrors = 0;
  for (let q = 0; q <= maxQ; q++) {
    rec = engine.recommend(SHORTLIST_K);
    const top = rec.shortlist[0];
    if (top === undefined) break;
    regrets.push(Math.max(0, best - value(ctx.index.get(top.localityId)!)));
    shares.push(rec.informationShare);
    const shortlistBest = Math.max(
      ...rec.shortlist.map((s) => value(ctx.index.get(s.localityId)!)),
    );
    judged.push({
      pBest: top.pBest,
      topIsBest: value(ctx.index.get(top.localityId)!) >= best,
      riskYen: rec.riskYen,
      realisedRegretYen: Math.max(0, best - shortlistBest),
    });
    if (q === maxQ) break;
    const evidence = nextEvidence(rec, env, noStop);
    if (evidence === null) {
      carried = maxQ - q;
      break;
    }
    if (!engine.observe(evidence).ok) observeErrors++;
  }
  if (rec === undefined || regrets.length === 0) return null;
  padTo(regrets, maxQ + 1);
  padTo(shares, maxQ + 1);
  return {
    regrets,
    shares,
    judged,
    stopReason: rec.stopReason ?? "none",
    carried,
    observeErrors,
    shortlist: rec.shortlist,
  };
}

/** An interview that ended early keeps its last value for the remaining steps. */
function padTo(values: number[], length: number): void {
  while (values.length < length) values.push(values[values.length - 1]!);
}

function bestValue(value: (a: number) => number, feasibleIdx: readonly number[]): number {
  let best = -Infinity;
  for (const a of feasibleIdx) if (value(a) > best) best = value(a);
  return best;
}

export function runSimulation(scoring: FormScoring, input: SimulationInput): SimulationResult {
  const { people, questions: maxQ, seed } = input;
  const areas = [...input.areas];

  // The engine under test and the hidden people use different seeds, and different models.
  const engine = createEngine(areas, input.params, seed);
  const pr = engine.setProfile(input.profile, input.anchorTimes);
  const profile = engine.snapshot().profile;
  const ctx = buildAreaContext(areas, input.params, profile, input.anchorTimes);
  const hiddenSeed = (seed ^ 0x5bd1e995) >>> 0;
  const users = input.makeUsers
    ? input.makeUsers(ctx.scale, hiddenSeed)
    : generateUsers(people, hiddenSeed);
  const pickRng = createRng((seed ^ 0x9e3779b1) >>> 0);
  // Each person lives in one draw of the rent and travel-time errors the engine models, so "truly best" means best in their own world.
  const feasibleIdx = Array.from(ctx.feasible.keys()).filter((a) => ctx.feasible[a]);
  const truth = noisyUtilities(asBelief(users, ctx.scale), ctx, profile, hiddenSeed, feasibleIdx);
  const column = new Map(feasibleIdx.map((a, c) => [a, c]));
  const rng = createRng((seed ^ 0x2545f491) >>> 0);

  const formPreferences = createFormPreferences(users);
  const candidates = formCandidates(ctx, profile.layout ?? "1K");
  const monthlyBudgetYen = profile.budget?.value ?? ctx.scale;
  const maxCommuteMinutes = profile.commuteCap?.value ?? profile.anchors[0]?.cap?.value ?? 180;

  const sample: RunSample = {
    agentRegret: Array.from({ length: maxQ + 1 }, () => []),
    formRegret: [],
    informationShare: Array.from({ length: maxQ + 1 }, () => []),
    calibration: [],
    questionsAsked: [],
    stopReasons: {},
  };
  let skipped = 0;
  let carried = 0;
  let observeErrors = 0;

  for (let p = 0; p < people; p++) {
    const user = users[p]!;
    const value = (a: number): number => truth.u[p * feasibleIdx.length + column.get(a)!]!;
    const best = bestValue(value, feasibleIdx);
    const formPick = formTopPick(scoring, candidates, {
      monthlyBudgetYen,
      maxCommuteMinutes,
      preferences: formPreferences(user),
    });
    if (!Number.isFinite(best) || formPick === null) {
      skipped++;
      continue;
    }
    const interview = interviewPerson(
      { ctx, profile, value, user, rng, engine },
      best,
      maxQ,
      input.noStop ?? false,
    );
    if (interview === null) {
      skipped++;
      continue;
    }
    carried += interview.carried;
    observeErrors += interview.observeErrors;
    interview.regrets.forEach((r, q) => sample.agentRegret[q]!.push(r));
    interview.shares.forEach((x, q) => sample.informationShare[q]!.push(x));
    if (input.collect && interview.shortlist.length >= 2) {
      const chosen = chooseProbit(
        interview.shortlist.map((s) => value(ctx.index.get(s.localityId)!)),
        ctx.scale,
        pickRng,
      );
      input.collect({
        person: p,
        evidence: engine.snapshot().evidence as Evidence[],
        shortlist: interview.shortlist.map((s) => s.localityId),
        finalPick: interview.shortlist[chosen]!.localityId,
      });
    }
    sample.formRegret.push(Math.max(0, best - value(ctx.index.get(formPick)!)));
    sample.calibration.push(...interview.judged);
    sample.questionsAsked.push(interview.judged.length - 1);
    sample.stopReasons[interview.stopReason] = (sample.stopReasons[interview.stopReason] ?? 0) + 1;
  }

  return {
    ...sample,
    rows: regretRows(sample.agentRegret),
    maxQuestions: maxQ,
    areas: ctx.areas.length,
    feasibleAreas: pr.feasibleCount,
    scaleYen: ctx.scale,
    skippedPeople: skipped,
    carriedForward: carried,
    observeErrors,
  };
}
