// The next question to ask: candidate pairs and a time trade-off, each scored
// by the expected value of its answer (docs/plans/engine-spec.md, "Ask or stop").
import { monthlyHours } from "./area-terms.js";
import { itemEpsilon, weightedMedian } from "./belief.js";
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

/** Pair questions are formed among this many areas of C, by P_best. */
const PAIR_POOL = 6;
/** One-way minutes saved in the time_tradeoff probe. */
const TRADEOFF_PROBE_MINUTES = 10;
/** The probe's yen is rounded to this, so it reads as a plain figure. */
const TRADEOFF_PROBE_ROUND_YEN = 100;

/** Hypothetical answers are logged as the direct routes would log them. */
const TAP = { strength: "normal", source: "tap" } as const;

type AskableQuestion = Extract<NextQuestion, { kind: "pair" | "time_tradeoff" }>;

/** A question the engine could ask: its answers as hypothetical taps, and the question given its EVOI. */
interface Probe {
  answers: Evidence[];
  question: (evoiYen: number) => AskableQuestion;
}

/** The candidate with the highest EVOI, first in candidate order on ties; null when there is none. */
export function bestQuestion(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pb: Float64Array,
  log: readonly Evidence[],
): { question: AskableQuestion; evoiYen: number } | null {
  const cols = Array.from(util.noisy.areaIdx).filter((a) => ctx.feasible[a]);
  if (cols.length === 0) return null;
  const now = bestExpectedUtility(util, belief.weights, cols);
  let best: { probe: Probe; value: number } | null = null;
  for (const probe of candidateQuestions(belief, util, ctx, profile, pb, cols, log)) {
    // EVOI >= 0 in exact arithmetic; the clamp drops rounding residue.
    const value = Math.max(
      0,
      valueAfterAnswer(probe.answers, belief, util, ctx, profile, cols) - now,
    );
    if (!best || value > best.value) best = { probe, value };
  }
  return best ? { question: best.probe.question(best.value), evoiYen: best.value } : null;
}

/**
 * Pairs among the top PAIR_POOL feasible areas of C by P_best, skipping any
 * already in the log as prefer_area (either order), plus one time_tradeoff
 * probe priced at the posterior-median c_T (P(accept) near one half).
 */
function candidateQuestions(
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  pb: Float64Array,
  cols: readonly number[],
  log: readonly Evidence[],
): Probe[] {
  const asked = new Set<string>();
  for (const e of log) if (e.type === "prefer_area") asked.add([e.a, e.b].sort().join("|"));
  const pool = [...cols].sort((x, y) => pb[y]! - pb[x]! || x - y).slice(0, PAIR_POOL);
  const probes: Probe[] = [];
  for (let x = 0; x < pool.length; x++) {
    for (let y = x + 1; y < pool.length; y++) {
      const ia = pool[x]!;
      const ib = pool[y]!;
      const a = ctx.areas[ia]!.locality_id;
      const b = ctx.areas[ib]!.locality_id;
      if (asked.has([a, b].sort().join("|"))) continue;
      probes.push({
        answers: [
          { ...TAP, type: "prefer_area", a, b },
          { ...TAP, type: "prefer_area", a: b, b: a },
        ],
        question: (evoiYen) => ({
          kind: "pair",
          a,
          b,
          pABeatsB: pABeatsB(util, belief.weights, ia, ib),
          evoiYen,
        }),
      });
    }
  }
  const trips = profile.anchors[0]?.tripsPerWeek;
  if (trips !== undefined && trips > 0) {
    const minutes = TRADEOFF_PROBE_MINUTES;
    const raw = weightedMedian(belief, C_T_INDEX) * monthlyHours(minutes, trips);
    const yen = Math.max(
      TRADEOFF_PROBE_ROUND_YEN,
      Math.round(raw / TRADEOFF_PROBE_ROUND_YEN) * TRADEOFF_PROBE_ROUND_YEN,
    );
    probes.push({
      answers: [true, false].map((accept): Evidence => ({
        ...TAP,
        type: "time_tradeoff",
        yen,
        minutes,
        accept,
      })),
      question: (evoiYen) => ({ kind: "time_tradeoff", yen, minutes, evoiYen }),
    });
  }
  return probes;
}

/**
 * sum_ans P(ans) max_x E[U_x | ans], x over `cols`, noise-free u; EVOI is this
 * minus max_x E[U_x].
 * pi(. | ans) is proportional to w ((1 - eps) L_ans + eps), the update replay
 * would make for a tap. P(ans) is predictive() normalised over the answers:
 * with the lapse floor the predictives of complementary answers sum to
 * 1 + eps, and normalising keeps sum_ans P(ans) pi(. | ans) = pi, so EVOI >= 0.
 */
function valueAfterAnswer(
  answers: readonly Evidence[],
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  cols: readonly number[],
): number {
  const n = belief.n;
  const L = new Float64Array(n);
  const post = new Float64Array(n);
  const p: number[] = [];
  const bestGiven: number[] = [];
  for (const ans of answers) {
    L.fill(0);
    likelihood(ans, belief, util, ctx, profile, L);
    const eps = itemEpsilon(ans);
    const pAns = predictive(belief.weights, L, eps);
    for (let i = 0; i < n; i++)
      post[i] = (belief.weights[i]! * ((1 - eps) * clampUnit(L[i]!) + eps)) / pAns;
    p.push(pAns);
    bestGiven.push(bestExpectedUtility(util, post, cols));
  }
  const total = p.reduce((s, x) => s + x, 0);
  return p.reduce((s, x, k) => s + (x / total) * bestGiven[k]!, 0);
}
