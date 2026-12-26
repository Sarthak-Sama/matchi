import type {
  Evidence,
  FeatureKey,
  LoggedEvidence,
  NextQuestion,
  RejectReason,
  ShortlistItem,
  Strength,
} from "./types";
import { FEATURE_LABELS, WEIGHT_LABELS } from "./types";

export function quieter(strength: Strength = "normal"): Evidence {
  return { type: "direction", feature: "residential_calm", sign: 1, strength, quote: "quieter" };
}

// The evidence union has no "rent" term, so cheaper and closer are the two answers to one time-for-money trade.
const TRADE_YEN = 10_000;
const TRADE_MINUTES = 10;

export function cheaper(strength: Strength = "normal"): Evidence {
  return {
    type: "time_tradeoff",
    yen: TRADE_YEN,
    minutes: TRADE_MINUTES,
    accept: false,
    strength,
    quote: "cheaper rather than faster",
  };
}

export function closer(strength: Strength = "normal"): Evidence {
  return {
    type: "time_tradeoff",
    yen: TRADE_YEN,
    minutes: TRADE_MINUTES,
    accept: true,
    strength,
    quote: "closer rather than cheaper",
  };
}

export function featureDirection(
  feature: FeatureKey,
  sign: 1 | -1,
  strength: Strength = "normal",
): Evidence {
  const label = FEATURE_LABELS[feature].toLowerCase();
  return {
    type: "direction",
    feature,
    sign,
    strength,
    quote: sign === 1 ? `more ${label}` : `less ${label}`,
  };
}

export function likeArea(item: ShortlistItem): Evidence {
  return {
    type: "like_area",
    area: item.localityId,
    strength: "normal",
    quote: `like ${areaName(item)}`,
  };
}

export function dislikeArea(item: ShortlistItem): Evidence {
  return {
    type: "dislike_area",
    area: item.localityId,
    strength: "normal",
    quote: `not ${areaName(item)}`,
  };
}

export type Reason = "too_expensive" | "too_far" | "too_noisy" | "too_quiet";

export type FeedbackKind = "like" | "not_for_me" | "hide" | "pin";

export const REASON_LABELS: Record<Reason, string> = {
  too_expensive: "Too expensive",
  too_far: "Too far",
  too_noisy: "Too noisy",
  too_quiet: "Too quiet",
};

export function reasonEvidence(reason: Reason): Evidence {
  switch (reason) {
    case "too_expensive":
      return cheaper();
    case "too_far":
      return closer();
    case "too_noisy":
      return quieter();
    case "too_quiet":
      return featureDirection("bars", 1);
  }
}

export function hideArea(item: ShortlistItem): Evidence {
  return { ...dislikeArea(item), strength: "strong" };
}

export function preferOverNeighbour(
  list: readonly ShortlistItem[],
  index: number,
): Evidence | null {
  const item = list[index];
  const other = list[index + 1] ?? list[index - 1];
  if (!item || !other) return null;
  return {
    type: "prefer_area",
    a: item.localityId,
    b: other.localityId,
    strength: "normal",
    quote: `${areaName(item)} over ${areaName(other)}`,
  };
}

export function preferPair(
  a: ShortlistItem | string,
  b: ShortlistItem | string,
  names: NameOf,
): Evidence {
  const idA = typeof a === "string" ? a : a.localityId;
  const idB = typeof b === "string" ? b : b.localityId;
  return {
    type: "prefer_area",
    a: idA,
    b: idB,
    strength: "normal",
    quote: `${names(idA)} over ${names(idB)}`,
  };
}

export function pickFromSet(chosen: string, set: readonly string[], names: NameOf): Evidence {
  return {
    type: "pick_from_set",
    chosen,
    set: [...set],
    strength: "normal",
    quote: `${names(chosen)} out of ${set.map(names).join(", ")}`,
  };
}

export type NameOf = (localityId: string) => string;

export function areaName(item: Pick<ShortlistItem, "nameEn" | "nameJa">): string {
  return item.nameEn && item.nameEn !== item.nameJa ? item.nameEn : item.nameJa;
}

export function makeNameOf(list: readonly ShortlistItem[]): NameOf {
  const byId = new Map(list.map((s) => [s.localityId, areaName(s)]));
  return (id) => byId.get(id) ?? id;
}

export const REJECT_LABELS: Record<RejectReason, string> = {
  cost: "too expensive",
  looks: "the look",
  too_far: "too far",
  too_small: "too small",
  condition: "its condition",
  shared: "shared facilities",
  area: "the area",
};

export function describeEvidence(e: Evidence, names: NameOf): string {
  switch (e.type) {
    case "prefer_area":
      return `Prefers ${names(e.a)} to ${names(e.b)}`;
    case "pick_from_set":
      return `Chose ${names(e.chosen)} from ${e.set.length} areas`;
    case "reject_area":
      return `Rejected ${names(e.rejected)} from ${e.set.length} areas`;
    case "direction":
      return `${e.sign === 1 ? "More" : "Less"} ${WEIGHT_LABELS[e.feature].toLowerCase()}`;
    case "magnitude":
      return `${WEIGHT_LABELS[e.feature]}: ${e.tier}`;
    case "compare_importance":
      return `${WEIGHT_LABELS[e.more]} matters more than ${WEIGHT_LABELS[e.less].toLowerCase()}`;
    case "time_tradeoff":
      return `${e.accept ? "Would" : "Would not"} pay ¥${e.yen.toLocaleString("en-US")} a month to save ${e.minutes} min each way`;
    case "like_area":
      return `Likes ${names(e.area)}`;
    case "dislike_area":
      return `Dislikes ${names(e.area)}`;
    case "no_preference":
      return `No preference on ${WEIGHT_LABELS[e.feature].toLowerCase()}`;
    case "household":
      return householdLine(e);
    case "amenity_tradeoff":
      return `${e.accept ? "Would" : "Would not"} pay ¥${e.yen.toLocaleString("en-US")} a month for more ${WEIGHT_LABELS[e.feature].toLowerCase()}`;
    case "rank_areas":
      return `Ranked ${e.ranked.map(names).join(" > ")}`;
    case "viewed_area":
      return `Looked at ${names(e.area)}`;
    case "choose_home":
      return "Would ask about a home";
    case "reject_home":
      return e.reason ? `Not for me: ${REJECT_LABELS[e.reason]}` : "Not for me";
    case "pick_style":
      return e.chosen.length === 1
        ? "Liked the look of a photo"
        : `Liked ${e.chosen.length} photos`;
    case "style_word":
      return `${e.sign === 1 ? "Likes" : "Not"} ${e.word}`;
  }
}

function householdLine(e: Extract<Evidence, { type: "household" }>): string {
  const parts: string[] = [];
  if (e.kids !== undefined) parts.push(e.kids ? "kids" : "no kids");
  if (e.pets !== undefined) parts.push(e.pets ? "pets" : "no pets");
  if (e.car !== undefined) parts.push(e.car ? "a car" : "no car");
  return `Household: ${parts.join(", ")}`;
}

export function withoutId(e: LoggedEvidence): Evidence {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the rest pattern is how the id is dropped
  const { id, ...evidence } = e;
  return evidence;
}

function tradeoffAnswer(
  q: Extract<NextQuestion, { kind: "time_tradeoff" }>,
  accept: boolean,
): Evidence {
  const e: Evidence = {
    type: "time_tradeoff",
    yen: q.yen,
    minutes: q.minutes,
    accept,
    strength: "normal",
  };
  return { ...e, quote: describeEvidence(e, makeNameOf([])) };
}

export function answersFor(
  q: NextQuestion,
  names: NameOf,
): { label: string; evidence: Evidence }[] {
  if (q.kind === "pair") {
    return [
      { label: names(q.a), evidence: preferPair(q.a, q.b, names) },
      { label: names(q.b), evidence: preferPair(q.b, q.a, names) },
    ];
  }
  if (q.kind === "pick_from_shortlist") {
    return q.set.map((id) => ({ label: names(id), evidence: pickFromSet(id, q.set, names) }));
  }
  if (q.kind === "time_tradeoff") {
    return [true, false].map((accept) => ({
      label: accept ? "Yes" : "No",
      evidence: tradeoffAnswer(q, accept),
    }));
  }
  return [];
}
