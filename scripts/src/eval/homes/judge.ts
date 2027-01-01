// What a ranking is worth to an invented person, and how sure we are of a difference.
import { type Place, type Ranking } from "../../../../shared/dist/engine/homes/recommend.js";
import { bootstrapMeans, mean, quantile } from "../../lib/stats.js";
import { worthOf, type Person, type PhotoCity, type Worth } from "./users.js";

export const PICKS = 3;
const FIRST_PAGE = 20;
const FIRST_HOMES = 10;

export interface Outcome {
  // Yen a month behind the person's own best pickable home.
  topPick: number;
  bestOfPicks: number;
  // The same, averaged over the first ten homes they could have, and how well they like the looks
  // of those: 0.5 is a random photo, 1 the one they love best.
  firstTen: number;
  liking: number;
  // How often the best home is among the picks, and in the first twenty.
  inPicks: number;
  inFirstPage: number;
}

export interface Judge {
  ranking: Ranking;
  worth: Worth;
  // Per building, its best unit to this person.
  ofBuilding: Float64Array;
  bestPickable: Place;
  best: Place;
}

export function judgeFor(person: Person, city: PhotoCity, ranking: Ranking, unseen: number): Judge {
  const worth = worthOf(person, city, ranking, unseen);
  const ofBuilding = bestPerBuilding(ranking, worth.seen);
  const better = (a: Place, b: Place): Place =>
    ofBuilding[b.building]! > ofBuilding[a.building]! ? b : a;
  const pickable = ranking.order.filter((place) => place.gate === null);
  return {
    ranking,
    worth,
    ofBuilding,
    best: ranking.order.reduce(better),
    bestPickable: pickable.reduce(better),
  };
}

export function bestPerBuilding({ scene }: Ranking, values: Float64Array): Float64Array {
  const { start } = scene.units;
  return Float64Array.from({ length: start.length - 1 }, (_, b) =>
    values.subarray(start[b]!, start[b + 1]!).reduce((top, yen) => Math.max(top, yen), -Infinity),
  );
}

// A home is judged by the room it is shown with, against the best room there is.
export function outcomeOf(judge: Judge, picks: readonly Place[], order: readonly Place[]): Outcome {
  const { worth, ofBuilding, bestPickable, best } = judge;
  const top = ofBuilding[bestPickable.building]!;
  const short = (place: Place): number => Math.max(0, top - worth.seen[place.unit]!);
  const behind = picks.map(short);
  const firstHomes = order.filter((place) => place.gate === null).slice(0, FIRST_HOMES);
  return {
    firstTen: mean(firstHomes.map(short)),
    liking: mean(firstHomes.map((place) => worth.liking[place.unit]!)),
    topPick: behind[0]!,
    bestOfPicks: Math.min(...behind),
    inPicks: Number(picks.some((place) => place.building === bestPickable.building)),
    inFirstPage: Number(
      order.slice(0, FIRST_PAGE).some((place) => place.building === best.building),
    ),
  };
}

export const averageOutcome = (outcomes: readonly Outcome[]): Outcome => ({
  topPick: mean(outcomes.map((o) => o.topPick)),
  bestOfPicks: mean(outcomes.map((o) => o.bestOfPicks)),
  firstTen: mean(outcomes.map((o) => o.firstTen)),
  liking: mean(outcomes.map((o) => o.liking)),
  inPicks: mean(outcomes.map((o) => o.inPicks)),
  inFirstPage: mean(outcomes.map((o) => o.inFirstPage)),
});

export interface Saving {
  yen: number;
  low: number;
  high: number;
}

// The same people twice, so what differs between people cancels out. 90% interval.
export function savingOf(gaps: readonly number[], seed: number): Saving {
  const means = bootstrapMeans([gaps], seed).map(([gap]) => gap!);
  return { yen: mean(gaps), low: quantile(means, 0.05), high: quantile(means, 0.95) };
}

export const savingText = ({ yen, low, high }: Saving): string => {
  const digits = Math.max(Math.abs(low), Math.abs(high)) < 20 ? 1 : 0;
  return `${yen.toFixed(digits)} (${low.toFixed(digits)} to ${high.toFixed(digits)})`;
};

export function signOf({ low, high }: Saving): string {
  if (low > 0) return "+";
  return high < 0 ? "-" : "";
}
