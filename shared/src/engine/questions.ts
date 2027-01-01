import { monthlyHours } from "./area-terms.js";
import { itemEpsilon } from "./belief.js";
import { weightedMedian } from "./belief-summary.js";
import { clampUnit, likelihood, predictive } from "./evidence.js";
import { bestExpectedUtility, pABeatsB } from "./utility.js";
import {
  C_T_INDEX,
  type AreaContext,
  type Belief,
  type Evidence,
  type NextQuestion,
  type Profile,
  type UtilityMatrix,
} from "./types.js";

const PAIR_POOL = 6;
const TRADEOFF_PROBE_MINUTES = 10;
const TRADEOFF_PROBE_ROUND_YEN = 100;

const TAP = { strength: "normal", source: "tap" } as const;

type AskableQuestion = Extract<NextQuestion, { kind: "pair" | "time_tradeoff" }>;

interface Probe {
  answers: Evidence[];
  question: (evoiYen: number) => AskableQuestion;
}

export function bestQuestion(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pBestByArea: Float64Array,
  log: readonly Evidence[],
): { question: AskableQuestion; evoiYen: number } | null {
  const feasibleColumns = Array.from(util.noisy.areaIdx).filter((a) => ctx.feasible[a]);
  if (feasibleColumns.length === 0) return null;
  const now = bestExpectedUtility(util, belief.weights, feasibleColumns);
  const probes = candidateQuestions(belief, util, ctx, profile, pBestByArea, feasibleColumns, log);
  let best: { probe: Probe; value: number } | null = null;
  for (const probe of probes) {
    const gain = valueAfterAnswer(probe.answers, belief, util, ctx, profile, feasibleColumns) - now;
    const value = Math.max(0, gain);
    if (!best || value > best.value) best = { probe, value };
  }
  return best ? { question: best.probe.question(best.value), evoiYen: best.value } : null;
}

const pairKey = (a: string, b: string): string => [a, b].sort().join("|");

function pairProbes(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  pBestByArea: Float64Array,
  feasibleColumns: readonly number[],
  log: readonly Evidence[],
): Probe[] {
  const asked = new Set<string>();
  for (const item of log) if (item.type === "prefer_area") asked.add(pairKey(item.a, item.b));
  const pool = [...feasibleColumns]
    .sort((x, y) => pBestByArea[y]! - pBestByArea[x]! || x - y)
    .slice(0, PAIR_POOL);
  const probes: Probe[] = [];
  for (let first = 0; first < pool.length; first++) {
    for (let second = first + 1; second < pool.length; second++) {
      const indexA = pool[first]!;
      const indexB = pool[second]!;
      const a = ctx.areas[indexA]!.locality_id;
      const b = ctx.areas[indexB]!.locality_id;
      if (asked.has(pairKey(a, b))) continue;
      probes.push({
        answers: [
          { ...TAP, type: "prefer_area", a, b },
          { ...TAP, type: "prefer_area", a: b, b: a },
        ],
        question: (evoiYen) => ({
          kind: "pair",
          a,
          b,
          pABeatsB: pABeatsB(util, belief.weights, indexA, indexB),
          evoiYen,
        }),
      });
    }
  }
  return probes;
}

export function timeTradeoffProbe(belief: Belief, profile: Profile): Probe | null {
  const trips = profile.anchors[0]?.tripsPerWeek;
  if (trips === undefined || !(trips > 0)) return null;
  const minutes = TRADEOFF_PROBE_MINUTES;
  const medianPrice = weightedMedian(belief, C_T_INDEX) * monthlyHours(minutes, trips);
  const yen = Math.max(
    TRADEOFF_PROBE_ROUND_YEN,
    Math.round(medianPrice / TRADEOFF_PROBE_ROUND_YEN) * TRADEOFF_PROBE_ROUND_YEN,
  );
  return {
    answers: [true, false].map((accept): Evidence => ({
      ...TAP,
      type: "time_tradeoff",
      yen,
      minutes,
      accept,
    })),
    question: (evoiYen) => ({ kind: "time_tradeoff", yen, minutes, evoiYen }),
  };
}

function candidateQuestions(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pBestByArea: Float64Array,
  feasibleColumns: readonly number[],
  log: readonly Evidence[],
): Probe[] {
  const probes = pairProbes(belief, util, ctx, pBestByArea, feasibleColumns, log);
  const tradeoff = timeTradeoffProbe(belief, profile);
  if (tradeoff) probes.push(tradeoff);
  return probes;
}

// Answer probabilities are normalised: with the lapse floor, complementary predictives sum to 1 + eps, which would make EVOI negative.
export function valueAfterAnswer(
  answers: readonly Evidence[],
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  feasibleColumns: readonly number[],
): number {
  const sampleCount = belief.n;
  const likelihoods = new Float64Array(sampleCount);
  const posterior = new Float64Array(sampleCount);
  const answerProbabilities: number[] = [];
  const bestGivenAnswer: number[] = [];
  for (const answer of answers) {
    likelihoods.fill(0);
    likelihood(answer, belief, util, ctx, profile, likelihoods);
    const epsilon = itemEpsilon(answer);
    const probability = predictive(belief.weights, likelihoods, epsilon);
    for (let i = 0; i < sampleCount; i++) {
      posterior[i] =
        (belief.weights[i]! * ((1 - epsilon) * clampUnit(likelihoods[i]!) + epsilon)) / probability;
    }
    answerProbabilities.push(probability);
    bestGivenAnswer.push(bestExpectedUtility(util, posterior, feasibleColumns));
  }
  const total = answerProbabilities.reduce((sum, probability) => sum + probability, 0);
  return answerProbabilities.reduce(
    (sum, probability, k) => sum + (probability / total) * bestGivenAnswer[k]!,
    0,
  );
}
