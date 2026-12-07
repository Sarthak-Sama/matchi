// Surprise and conflict: whether a new item contradicts what the belief
// already holds, and which earlier item explains it.
import { itemLogLikelihoods, weightsFromLogLikelihood } from "./belief.js";
import { predictive, surpriseThreshold } from "./evidence.js";
import type { Belief, BoundLikelihood, LoggedEvidence } from "./types.js";

export interface Conflict {
  itemId: string;
  conflictsWith: string;
}

/** A conflict must raise the item's predictive by at least this share of it to be named (noise in the replay is not a conflict). */
const MIN_CONFLICT_GAIN = 0.1;

/**
 * Whether a conflict is put to the person (clarify_conflict). Not when either
 * item is weak: weakening is how a resolution is recorded, so a resolved pair
 * is never asked about again, including after a restore.
 */
export function worthAsking(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  conflictsWith: string,
): boolean {
  const other = others.find((x) => x.id === conflictsWith);
  return item.strength !== "weak" && other !== undefined && other.strength !== "weak";
}

/**
 * Predictive of `item` under `before` (the belief from `others`) and whether it
 * is surprising. Surprise is judged without the lapse floor (epsilon 0): with
 * it, p >= eps, and a text pick among 5 (threshold 0.10) could never be
 * surprising. Epsilon still governs how far the belief moves, in replay.
 */
export function checkSurprise(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  before: Belief,
  prior: Belief,
  likelihood: BoundLikelihood,
): { p: number; surprising: boolean; conflictsWith?: string } {
  const L = new Float64Array(before.n);
  likelihood(item, before, L);
  const p = predictive(before.weights, L, 0);
  const surprising = p < surpriseThreshold(item);
  const conflictsWith =
    surprising && others.length > 0 ? findConflict(others, L, p, prior, likelihood) : undefined;
  if (conflictsWith === undefined) return { p, surprising };
  return { p, surprising, conflictsWith };
}

/**
 * The earlier item whose removal most raises the surprising item's predictive.
 * Under the correlated prior one item alone may not explain it: an absolute
 * "quiet is essential" also lifts affluence and appetite, and a second
 * statement in the same direction keeps the belief where it was when the first
 * is dropped. So pairs are scored too, and the best pair names the member
 * whose own removal gains more.
 */
function findConflict(
  others: readonly LoggedEvidence[],
  L: Float64Array,
  p: number,
  prior: Belief,
  likelihood: BoundLikelihood,
): string | undefined {
  const rows = itemLogLikelihoods(prior, others, likelihood);
  const total = new Float64Array(prior.n);
  for (const row of rows) for (let i = 0; i < prior.n; i++) total[i] = total[i]! + row[i]!;
  const gainWithout = (drop: readonly number[]): number => {
    const logLik = total.slice();
    for (const d of drop) for (let i = 0; i < prior.n; i++) logLik[i] = logLik[i]! - rows[d]![i]!;
    return predictive(weightsFromLogLikelihood(prior, logLik), L, 0) - p;
  };
  const single = rows.map((_, o) => gainWithout([o]));
  let best = -1;
  let bestGain = MIN_CONFLICT_GAIN * p;
  for (let o = 0; o < single.length; o++) {
    if (single[o]! > bestGain) {
      best = o;
      bestGain = single[o]!;
    }
  }
  for (let x = 0; x < rows.length; x++) {
    for (let y = x + 1; y < rows.length; y++) {
      const g = gainWithout([x, y]);
      if (g > bestGain) {
        best = single[x]! >= single[y]! ? x : y;
        bestGain = g;
      }
    }
  }
  return best >= 0 ? others[best]!.id : undefined;
}
