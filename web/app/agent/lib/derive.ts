import { areaName } from "./evidence";
import {
  FEATURE_LABELS,
  PARAM_LABELS,
  type FeatureKey,
  type LoggedEvidence,
  type ParamKey,
  type Recommendation,
  type ShortlistItem,
} from "./types";

export function plainParam(param: ParamKey): string {
  return param === "c_t"
    ? "a short commute"
    : param === "lambda_b"
      ? "staying under budget"
      : param === "gamma"
        ? "staying under your commute cap"
        : param === "affluence" || param === "appetite"
          ? PARAM_LABELS[param].toLowerCase()
          : FEATURE_LABELS[param].toLowerCase();
}
/** Cards within this much of #1's chance of being best read as close options. */
const CLOSE_PBEST_GAP = 0.05;
/** A feature gap smaller than this (yen a month of value) is not worth a word on the card. */
const MIN_FEATURE_GAP_YEN = 300;

/** The label is relative to the list: pBest is a chance of being best, not a fit score. */
export function matchLabel(item: ShortlistItem, list: readonly ShortlistItem[]): string {
  const top = list[0];
  if (!top || item.localityId === top.localityId) return "Best fit so far";
  const close = list.filter((s) => s.pBest >= top.pBest - CLOSE_PBEST_GAP).length;
  if (item.pBest < top.pBest - CLOSE_PBEST_GAP) return "Worth a look";
  return close <= 2 ? "Close second" : `One of ${close} close options`;
}
/** Whole percent, the same rounding the chat uses; a tiny positive chance is not shown as zero. */
export function chanceLabel(value: number): string {
  return value > 0 && value < 0.005 ? "less than 1%" : `${Math.round(value * 100)}%`;
}
export function whyLine(item: ShortlistItem, list: readonly ShortlistItem[]): string {
  let line = "";
  if (item.role)
    line = `Best if ${plainParam(item.role.param)} matters ${item.role.direction === "higher" ? "more" : "less"} to you.`;
  else {
    const positive = (Object.keys(item.breakdown.features) as (keyof typeof FEATURE_LABELS)[])
      .filter((k) => item.breakdown.features[k] > 0)
      .sort((a, b) => item.breakdown.features[b] - item.breakdown.features[a]);
    if (positive[0]) line = `Strong on ${FEATURE_LABELS[positive[0]].toLowerCase()}.`;
  }
  if (list.length > 1 && list.every((s) => s.rentYen >= item.rentYen)) line += " Cheapest here.";
  if (
    item.commuteMinutes !== null &&
    list.length > 1 &&
    list.every((s) => s.commuteMinutes !== null && s.commuteMinutes >= item.commuteMinutes!)
  )
    line += " Shortest ride.";
  return line.trim() || tradeoffLine(item, list[0] ?? item);
}
const FEATURE_GAP_WORDS: Partial<Record<FeatureKey, [better: string, worse: string]>> = {
  residential_calm: ["quieter", "livelier"],
  road_rail_exposure: ["less road and rail noise", "more road and rail noise"],
  station_walk: ["closer to the station", "farther from the station"],
};
function featureGapWord(feature: FeatureKey, better: boolean): string {
  const words = FEATURE_GAP_WORDS[feature];
  if (words) return better ? words[0] : words[1];
  return `${better ? "better" : "weaker"} ${FEATURE_LABELS[feature].toLowerCase()}`;
}
/** How an area differs from the top pick: "¥8k cheaper, +6 min, quieter". Empty for the top pick itself. */
export function tradeoffLine(item: ShortlistItem, top: ShortlistItem): string {
  if (item.localityId === top.localityId) return "";
  const parts: string[] = [];
  const rentK = Math.round(Math.abs(item.rentYen - top.rentYen) / 1000);
  if (rentK > 0) parts.push(`¥${rentK}k ${item.rentYen < top.rentYen ? "cheaper" : "pricier"}`);
  if (item.commuteMinutes !== null && top.commuteMinutes !== null) {
    const minutes = Math.round(item.commuteMinutes - top.commuteMinutes);
    if (minutes !== 0) parts.push(`${minutes > 0 ? "+" : "−"}${Math.abs(minutes)} min`);
  }
  const gaps = (Object.keys(item.breakdown.features) as FeatureKey[])
    .map((k) => ({ k, gap: item.breakdown.features[k] - top.breakdown.features[k] }))
    .filter(({ gap }) => Math.abs(gap) >= MIN_FEATURE_GAP_YEN)
    .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  if (gaps[0]) parts.push(featureGapWord(gaps[0].k, gaps[0].gap > 0));
  return parts.join(", ");
}
/** "about ¥70–82k": rent is modelled, so it is shown as the range it could plausibly fall in. */
export function rentRangeLabel([lo, hi]: readonly [number, number]): string {
  const [a, b] = [Math.round(lo / 1000), Math.round(hi / 1000)];
  return a === b ? `about ¥${a}k` : `about ¥${a}–${b}k`;
}
/** "18–24 min" */
export function minutesRangeLabel([lo, hi]: readonly [number, number]): string {
  const [a, b] = [Math.round(lo), Math.round(hi)];
  return a === b ? `${a} min` : `${a}–${b} min`;
}
/** The commute as a range or "N min"; null when no commute is set. */
export function commuteLabel(item: ShortlistItem): string | null {
  if (item.commuteMinutes === null) return null;
  if (item.commuteRange) return minutesRangeLabel(item.commuteRange);
  return `${Math.round(item.commuteMinutes)} min`;
}
const PARETO_LABELS = { cheapest: "Cheapest", closest: "Closest", balanced: "Balanced alternative" } as const;
/** R10: the other readings of the answer that this area stands for. */
export function paretoTags(pareto: Recommendation["pareto"], localityId: string): string[] {
  return (Object.keys(PARETO_LABELS) as (keyof typeof PARETO_LABELS)[])
    .filter((k) => pareto[k] === localityId)
    .map((k) => PARETO_LABELS[k]);
}
export function confidenceMeter(
  rec: Pick<Recommendation, "riskYen" | "shouldStop" | "stopReason"> & { priorDriven?: boolean },
) {
  // Monthly uncertainty thresholds: ¥300 / ¥1,000 / ¥3,000 / ¥8,000. These describe learning, not data quality.
  const bandSteps =
    rec.riskYen < 300 ? 5 : rec.riskYen < 1000 ? 4 : rec.riskYen < 3000 ? 3 : rec.riskYen < 8000 ? 2 : 1;
  // R16: a belief that has barely moved off the prior is not "known", whatever the risk says.
  if (rec.priorDriven)
    return { steps: Math.min(bandSteps, 2), caption: "Based mostly on typical preferences so far." };
  if (rec.stopReason === "question_limit")
    return {
      steps: bandSteps,
      caption: "I’ve asked enough questions; the top few are still close.",
    };
  if (rec.shouldStop || bandSteps === 5) return { steps: 5, caption: "That’s enough to go on." };
  const caption =
    bandSteps === 4
      ? "Getting a clear picture"
      : bandSteps === 3
        ? "Getting to know your week"
        : "Still getting to know you";
  return { steps: bandSteps, caption };
}
export function groupEvidence(items: readonly LoggedEvidence[]) {
  const groups = new Map<string, { item: LoggedEvidence; count: number }>();
  for (const item of items) {
    // Without a quote, group only the identical claim; do not merge unrelated directions.
    const claim = { ...item } as Partial<LoggedEvidence>;
    delete claim.id;
    const key = item.quote ? `${item.type}:${item.quote}` : JSON.stringify(claim);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { item, count: 1 });
  }
  return [...groups.values()];
}
export function rankDeltas(
  previous: readonly string[],
  next: readonly string[],
): Record<string, number | "New"> {
  return Object.fromEntries(
    next.map((id, i) => {
      const old = previous.indexOf(id);
      return [id, old < 0 ? "New" : old - i];
    }),
  );
}
const MAX_NAMED_IN_CHANGE = 2;
/** "A and B", or "A, B and 3 more" past two names. */
function nameList(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMED_IN_CHANGE);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.join(" and ");
}
/** What a new shortlist changed: the new #1, areas that came in or dropped out, else a reorder. Empty when nothing changed. */
export function describeShortlistChange(
  previous: readonly ShortlistItem[],
  next: readonly ShortlistItem[],
): string {
  if (!previous.length || !next.length) return "";
  const before = new Set(previous.map((s) => s.localityId));
  const after = new Set(next.map((s) => s.localityId));
  const entered = next.filter((s) => !before.has(s.localityId)).map(areaName);
  const left = previous.filter((s) => !after.has(s.localityId)).map(areaName);
  const parts: string[] = [];
  if (previous[0]!.localityId !== next[0]!.localityId) parts.push(`New #1: ${areaName(next[0]!)}.`);
  if (entered.length) parts.push(`Added: ${nameList(entered)}.`);
  if (left.length) parts.push(`Dropped: ${nameList(left)}.`);
  if (parts.length) return parts.join(" ");
  const sameOrder = previous.every((s, i) => s.localityId === next[i]?.localityId);
  return sameOrder ? "" : "Same places, new order.";
}
/** The API can return default recommendations before the user gives any details. */
export function hasBrief(
  profile:
    { anchors: unknown[]; budget?: unknown; commuteCap?: unknown; layout?: string } | undefined,
): boolean {
  return (
    !!profile &&
    !!(profile.anchors.length || profile.budget || profile.commuteCap || profile.layout)
  );
}
