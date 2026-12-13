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

export type MakeUsers = (scale: number, seed: number) => HiddenUser[];

export interface SimulatedSession {
  person: number;
  evidence: Evidence[];
  shortlist: string[];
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
  noStop?: boolean;
  makeUsers?: MakeUsers;
  collect?: (session: SimulatedSession) => void;
}

export interface SimConfig {
  people: number;
  seeds: number;
  questions: number;
  seed: number;
}

export interface RegretRow {
  questions: number;
  n: number;
  medianYen: number;
  p90Yen: number;
  meanYen: number;
}

export interface RunSample {
  agentRegret: number[][];
  formRegret: number[];
  informationShare: number[][];
  calibration: CalibrationSample[];
  questionsAsked: number[];
  stopReasons: Record<string, number>;
}

export interface SimulationResult extends RunSample {
  rows: RegretRow[];
  maxQuestions: number;
  areas: number;
  feasibleAreas: number;
  scaleYen: number;
  skippedPeople: number;
  carriedForward: number;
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

const monthlyHours = (minutes: number, tripsPerWeek: number): number =>
  (52 / 12) * tripsPerWeek * ((2 * minutes) / 60);

interface InterviewEnv {
  ctx: AreaContext;
  profile: Profile;
  worth: (localityId: string) => number;
  user: HiddenUser;
  rng: Rng;
  engine: Engine;
}

function disagreement(evidence: Evidence, worth: (id: string) => number): number {
  switch (evidence.type) {
    case "pick_from_set":
      return Math.max(...evidence.set.map(worth)) - worth(evidence.chosen);
    case "prefer_area":
      return worth(evidence.b) - worth(evidence.a);
    default:
      return 0;
  }
}

function resolveConflict(
  q: Extract<NextQuestion, { kind: "clarify_conflict" }>,
  env: InterviewEnv,
): Evidence | null {
  const conflicting = env.engine
    .snapshot()
    .evidence.filter((e) => e.id === q.itemId || e.id === q.conflictsWith);
  const [mostWrong] = conflicting.sort(
    (x, y) => disagreement(y, env.worth) - disagreement(x, env.worth),
  );
  if (mostWrong?.id === undefined) return null;
  env.engine.removeEvidence(mostWrong.id);
  const weakened: Evidence = { ...mostWrong, strength: "weak" };
  delete (weakened as { id?: string }).id;
  return weakened;
}

function answerQuestion(q: NextQuestion, env: InterviewEnv): Evidence | null {
  const { ctx, worth, rng } = env;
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
    case "clarify_conflict":
      return resolveConflict(q, env);
    case "profile_fact":
      return null;
  }
}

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
  carried: number;
  observeErrors: number;
  shortlist: Recommendation["shortlist"];
}

function clearEvidence(engine: Engine): void {
  for (const item of engine.snapshot().evidence) if (item.id) engine.removeEvidence(item.id);
}

function interviewPerson(
  env: InterviewEnv,
  best: number,
  maxQ: number,
  noStop: boolean,
): Interview | null {
  const { engine, worth } = env;
  clearEvidence(engine);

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
    regrets.push(Math.max(0, best - worth(top.localityId)));
    shares.push(rec.informationShare);
    const shortlistBest = Math.max(...rec.shortlist.map((s) => worth(s.localityId)));
    judged.push({
      pBest: top.pBest,
      topIsBest: worth(top.localityId) >= best,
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

function padTo(values: number[], length: number): void {
  while (values.length < length) values.push(values[values.length - 1]!);
}

function bestValue(value: (a: number) => number, feasibleIdx: readonly number[]): number {
  let best = -Infinity;
  for (const a of feasibleIdx) if (value(a) > best) best = value(a);
  return best;
}

interface RunSetup {
  engine: Engine;
  ctx: AreaContext;
  profile: Profile;
  users: HiddenUser[];
  feasibleIdx: number[];
  truth: ReturnType<typeof noisyUtilities>;
  column: Map<number, number>;
  rng: Rng;
  pickRng: Rng;
  formPreferences: ReturnType<typeof createFormPreferences>;
  candidates: ReturnType<typeof formCandidates>;
  monthlyBudgetYen: number;
  maxCommuteMinutes: number;
  feasibleCount: number;
}

function prepareRun(input: SimulationInput): RunSetup {
  const { people, seed } = input;
  const areas = [...input.areas];

  const engine = createEngine(areas, input.params, seed);
  const setProfileResult = engine.setProfile(input.profile, input.anchorTimes);
  const profile = engine.snapshot().profile;
  const ctx = buildAreaContext(areas, input.params, profile, input.anchorTimes);
  const hiddenSeed = (seed ^ 0x5bd1e995) >>> 0;
  const users = input.makeUsers
    ? input.makeUsers(ctx.scale, hiddenSeed)
    : generateUsers(people, hiddenSeed);
  const pickRng = createRng((seed ^ 0x9e3779b1) >>> 0);
  const feasibleIdx = Array.from(ctx.feasible.keys()).filter((a) => ctx.feasible[a]);
  const truth = noisyUtilities(asBelief(users, ctx.scale), ctx, profile, hiddenSeed, feasibleIdx);
  const column = new Map(feasibleIdx.map((a, c) => [a, c]));
  const rng = createRng((seed ^ 0x2545f491) >>> 0);

  return {
    engine,
    ctx,
    profile,
    users,
    feasibleIdx,
    truth,
    column,
    rng,
    pickRng,
    formPreferences: createFormPreferences(users),
    candidates: formCandidates(ctx, profile.layout ?? "1K"),
    monthlyBudgetYen: profile.budget?.value ?? ctx.scale,
    maxCommuteMinutes: profile.commuteCap?.value ?? profile.anchors[0]?.cap?.value ?? 180,
    feasibleCount: setProfileResult.feasibleCount,
  };
}

function emptySample(maxQuestions: number): RunSample {
  return {
    agentRegret: Array.from({ length: maxQuestions + 1 }, () => []),
    formRegret: [],
    informationShare: Array.from({ length: maxQuestions + 1 }, () => []),
    calibration: [],
    questionsAsked: [],
    stopReasons: {},
  };
}

interface Tally {
  skipped: number;
  carried: number;
  observeErrors: number;
}

function simulatePerson(
  scoring: FormScoring,
  input: SimulationInput,
  setup: RunSetup,
  person: number,
  sample: RunSample,
  tally: Tally,
): void {
  const { ctx, engine, feasibleIdx } = setup;
  const user = setup.users[person]!;
  const value = (a: number): number =>
    setup.truth.u[person * feasibleIdx.length + setup.column.get(a)!]!;
  const best = bestValue(value, feasibleIdx);
  const formPick = formTopPick(scoring, setup.candidates, {
    monthlyBudgetYen: setup.monthlyBudgetYen,
    maxCommuteMinutes: setup.maxCommuteMinutes,
    preferences: setup.formPreferences(user),
  });
  if (!Number.isFinite(best) || formPick === null) {
    tally.skipped++;
    return;
  }
  const worth = (id: string): number => value(ctx.index.get(id)!);
  const interview = interviewPerson(
    { ctx, profile: setup.profile, worth, user, rng: setup.rng, engine },
    best,
    input.questions,
    input.noStop ?? false,
  );
  if (interview === null) {
    tally.skipped++;
    return;
  }
  tally.carried += interview.carried;
  tally.observeErrors += interview.observeErrors;
  interview.regrets.forEach((r, q) => sample.agentRegret[q]!.push(r));
  interview.shares.forEach((x, q) => sample.informationShare[q]!.push(x));
  if (input.collect && interview.shortlist.length >= 2) {
    const chosen = chooseProbit(
      interview.shortlist.map((s) => worth(s.localityId)),
      ctx.scale,
      setup.pickRng,
    );
    input.collect({
      person,
      evidence: engine.snapshot().evidence as Evidence[],
      shortlist: interview.shortlist.map((s) => s.localityId),
      finalPick: interview.shortlist[chosen]!.localityId,
    });
  }
  sample.formRegret.push(Math.max(0, best - worth(formPick)));
  sample.calibration.push(...interview.judged);
  sample.questionsAsked.push(interview.judged.length - 1);
  sample.stopReasons[interview.stopReason] = (sample.stopReasons[interview.stopReason] ?? 0) + 1;
}

export function runSimulation(scoring: FormScoring, input: SimulationInput): SimulationResult {
  const setup = prepareRun(input);
  const sample = emptySample(input.questions);
  const tally: Tally = { skipped: 0, carried: 0, observeErrors: 0 };
  for (let person = 0; person < input.people; person++)
    simulatePerson(scoring, input, setup, person, sample, tally);

  return {
    ...sample,
    rows: regretRows(sample.agentRegret),
    maxQuestions: input.questions,
    areas: setup.ctx.areas.length,
    feasibleAreas: setup.feasibleCount,
    scaleYen: setup.ctx.scale,
    skippedPeople: tally.skipped,
    carriedForward: tally.carried,
    observeErrors: tally.observeErrors,
  };
}
