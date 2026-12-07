import { withoutId } from "./evidence";
import {
  FEATURE_LABELS,
  PARAM_LABELS,
  type FeatureKey,
  type LoggedEvidence,
  type ParamKey,
  type Recommendation,
  type ShortlistItem,
} from "./types";

const PARAM_PLAIN: Partial<Record<ParamKey, string>> = {
  c_t: "a short commute",
  lambda_b: "staying under budget",
  gamma: "staying under your commute cap",
};

export function plainParam(param: ParamKey): string {
  return PARAM_PLAIN[param] ?? PARAM_LABELS[param].toLowerCase();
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

export function chanceLabel(value: number): string {
  return value > 0 && value < 0.0001 ? "less than 0.01%" : `${Number((value * 100).toFixed(2))}%`;
}

/** What stands out about an area; empty when nothing does. */
export function highlightLine(item: ShortlistItem, list: readonly ShortlistItem[]): string {
  let line = "";
  if (item.role) {
    const more = item.role.direction === "higher" ? "more" : "less";
    line = `Best if ${plainParam(item.role.param)} matters ${more} to you.`;
  } else {
    const features = item.breakdown.features;
    const strongest = (Object.keys(features) as FeatureKey[])
      .filter((k) => features[k] > 0)
      .sort((a, b) => features[b] - features[a])[0];
    if (strongest) line = `Strong on ${FEATURE_LABELS[strongest].toLowerCase()}.`;
  }
  if (list.length > 1 && list.every((s) => s.rentYen >= item.rentYen)) line += " Cheapest here.";
  if (isShortestCommute(item, list)) line += " Shortest ride.";
  return line.trim();
}

function isShortestCommute(item: ShortlistItem, list: readonly ShortlistItem[]): boolean {
  const minutes = item.commuteMinutes;
  if (minutes === null || list.length < 2) return false;
  return list.every((s) => s.commuteMinutes !== null && s.commuteMinutes >= minutes);
}

export function whyLine(item: ShortlistItem, list: readonly ShortlistItem[]): string {
  return highlightLine(item, list) || tradeoffLine(item, list[0] ?? item);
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

export function minutesRangeLabel([lo, hi]: readonly [number, number]): string {
  const [a, b] = [Math.round(lo), Math.round(hi)];
  return a === b ? `${a} min` : `${a}–${b} min`;
}

export function commuteLabel(minutes: number, range: readonly [number, number] | null): string {
  return range ? minutesRangeLabel(range) : `${Math.round(minutes)} min`;
}

const PARETO_LABELS = {
  cheapest: "Cheapest",
  closest: "Closest",
  balanced: "Balanced alternative",
} as const;

export function paretoTags(pareto: Recommendation["pareto"], localityId: string): string[] {
  return (Object.keys(PARETO_LABELS) as (keyof typeof PARETO_LABELS)[])
    .filter((k) => pareto[k] === localityId)
    .map((k) => PARETO_LABELS[k]);
}

/** Monthly uncertainty in yen below which the meter shows that many steps. Describes learning, not data quality. */
const RISK_BANDS = [
  [300, 5],
  [1000, 4],
  [3000, 3],
  [8000, 2],
] as const;

const LEARNING_CAPTIONS: Record<number, string> = {
  4: "Getting a clear picture",
  3: "Getting to know your week",
  2: "Still getting to know you",
  1: "Still getting to know you",
};

export function confidenceMeter(
  rec: Pick<Recommendation, "riskYen" | "shouldStop" | "stopReason" | "priorDriven">,
) {
  const bandSteps = RISK_BANDS.find(([max]) => rec.riskYen < max)?.[1] ?? 1;
  // A belief that has barely moved off the prior is not "known", whatever the risk says.
  if (rec.priorDriven) {
    return {
      steps: Math.min(bandSteps, 2),
      caption: "Based mostly on typical preferences so far.",
    };
  }
  if (rec.stopReason === "question_limit") {
    return {
      steps: bandSteps,
      caption: "I’ve asked enough questions; the top few are still close.",
    };
  }
  if (rec.shouldStop || bandSteps === 5) return { steps: 5, caption: "That’s enough to go on." };
  return { steps: bandSteps, caption: LEARNING_CAPTIONS[bandSteps]! };
}

export function groupEvidence(items: readonly LoggedEvidence[]) {
  const groups = new Map<string, { item: LoggedEvidence; count: number }>();
  for (const item of items) {
    // Without a quote, group only the identical claim; do not merge unrelated directions.
    const key = item.quote ? `${item.type}:${item.quote}` : JSON.stringify(withoutId(item));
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

type LikeAreaEvidence = Extract<LoggedEvidence, { type: "like_area" }>;

function isLikeArea(evidence: LoggedEvidence): evidence is LikeAreaEvidence {
  return evidence.type === "like_area";
}

/** The area the person ended on: the last one pinned, else the last one they liked. */
export function finalPickFor(
  evidence: readonly LoggedEvidence[],
  pinned: readonly ShortlistItem[],
): string | undefined {
  const lastPinned = pinned.at(-1);
  if (lastPinned) return lastPinned.localityId;
  const liked = [...evidence].reverse().find(isLikeArea);
  return liked?.area;
}
