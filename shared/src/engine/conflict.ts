import { itemLogLikelihoods, weightsFromLogLikelihood } from "./belief.js";
import { predictive, surpriseThreshold } from "./evidence.js";
import type { Belief, BoundLikelihood, LoggedEvidence } from "./types.js";

export interface Conflict {
  itemId: string;
  conflictsWith: string;
}

const MIN_CONFLICT_GAIN = 0.1;
const NO_LAPSE_FLOOR = 0;

// Someone may ask about several homes. Two of those answers only clash when one was picked over the other.
function wouldAskAboutBoth(a: LoggedEvidence, b: LoggedEvidence): boolean {
  if (a.type !== "choose_home" || b.type !== "choose_home") return false;
  const beat = (won: typeof a, lost: typeof a): boolean =>
    won.over.some(({ house }) => house === lost.chosen.house);
  return !beat(a, b) && !beat(b, a);
}

export function worthAsking(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  conflictsWith: string,
): boolean {
  const other = others.find((candidate) => candidate.id === conflictsWith);
  if (item.strength === "weak" || other === undefined || other.strength === "weak") return false;
  return !wouldAskAboutBoth(item, other);
}

export function checkSurprise(
  item: LoggedEvidence,
  others: readonly LoggedEvidence[],
  before: Belief,
  prior: Belief,
  likelihood: BoundLikelihood,
): { p: number; surprising: boolean; conflictsWith?: string } {
  const likelihoods = new Float64Array(before.n);
  likelihood(item, before, likelihoods);
  const p = predictive(before.weights, likelihoods, NO_LAPSE_FLOOR);
  const surprising = p < surpriseThreshold(item);
  const canExplain = surprising && others.length > 0;
  const conflictsWith = canExplain
    ? findConflict(others, likelihoods, p, prior, likelihood)
    : undefined;
  if (conflictsWith === undefined) return { p, surprising };
  return { p, surprising, conflictsWith };
}

function findConflict(
  others: readonly LoggedEvidence[],
  likelihoods: Float64Array,
  p: number,
  prior: Belief,
  likelihood: BoundLikelihood,
): string | undefined {
  const rows = itemLogLikelihoods(prior, others, likelihood);
  const total = new Float64Array(prior.n);
  for (const row of rows) for (let i = 0; i < prior.n; i++) total[i] = total[i]! + row[i]!;
  const gainWithout = (dropped: readonly number[]): number => {
    const logLik = total.slice();
    for (const item of dropped) {
      for (let i = 0; i < prior.n; i++) logLik[i] = logLik[i]! - rows[item]![i]!;
    }
    return predictive(weightsFromLogLikelihood(prior, logLik), likelihoods, NO_LAPSE_FLOOR) - p;
  };
  const singleGains = rows.map((_, item) => gainWithout([item]));
  let best = -1;
  let bestGain = MIN_CONFLICT_GAIN * p;
  for (let item = 0; item < singleGains.length; item++) {
    if (singleGains[item]! > bestGain) {
      best = item;
      bestGain = singleGains[item]!;
    }
  }
  for (let first = 0; first < rows.length; first++) {
    for (let second = first + 1; second < rows.length; second++) {
      const pairGain = gainWithout([first, second]);
      if (pairGain > bestGain) {
        best = singleGains[first]! >= singleGains[second]! ? first : second;
        bestGain = pairGain;
      }
    }
  }
  return best >= 0 ? others[best]!.id : undefined;
}
