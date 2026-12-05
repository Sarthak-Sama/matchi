import { yen } from "./format";
import type { NameOf } from "./evidence";
import {
  PARAM_LABELS,
  termLabel,
  type Breakdown,
  type BreakdownTerm,
  type Comparison,
  type FeatureKey,
  type WhyNot,
} from "./types";

function overshoot(w: Extract<WhyNot, { kind: "fails_firm_limit" }>): string {
  if (w.unit === "yen") return ` by ${yen(w.by)} a month`;
  if (w.unit === "minutes") return ` by ${Math.round(w.by)} min`;
  return "";
}

export function describeWhyNot(w: WhyNot, names: NameOf): string {
  const name = names(w.localityId);
  switch (w.kind) {
    case "unknown_area":
      return `${w.localityId} is not an area the guide knows.`;
    case "is_top_pick":
      return `${name} is already the top pick.`;
    case "fails_firm_limit": {
      const by = overshoot(w);
      const reason: Record<typeof w.limit, string> = {
        budget: `it is over your firm budget${by}`,
        commute_cap: `it is over your firm commute cap${by}`,
        null_rent: "there is no rent data for it",
        null_lifestyle: "its lifestyle data is incomplete",
        no_access: "its access data is missing",
        disconnected: "it cannot be reached from your anchor",
        uninhabited: "almost nobody lives there",
      };
      return `${name} is left out because ${reason[w.limit]}.`;
    }
    case "wins_for_some":
      return `${name} would be the best pick (${inTen(w.weight)}) if your priorities are a bit different, for example if ${PARAM_LABELS[w.param].toLowerCase()} mattered about ${w.ratio.toFixed(1)} times as much as I assume.`;
    case "needs_weight_change":
      return `${name} would win only if ${termLabel(w.term).toLowerCase()} counted about ${w.factor.toFixed(1)} times as much; today it trails by ${yen(w.gapYen)} a month. ${beatsTop(w.pWin, name)}`;
    case "dominated":
      return `${name} trails the top pick by ${yen(w.gapYen)} a month and is not ahead on anything that matters to you. ${beatsTop(w.pWin, name)}`;
  }
}

/** "about 6 in 10": a share as a count out of ten, never below 1 for a non-zero share. */
export function inTen(share: number): string {
  const n = Math.round(share * 10);
  return `about ${share > 0 ? Math.max(1, n) : 0} in 10`;
}

function beatsTop(pWin: number, name: string): string {
  return pWin < 0.05
    ? `${name} rarely comes out ahead of the top pick, even allowing for what I'm unsure about.`
    : `Allowing for what I'm unsure about, ${name} still comes out ahead of the top pick (${inTen(pWin)}).`;
}

/** One plain sentence for a pairwise comparison; `pABeatsB` is the share of cases where a is ahead. */
export function compareVerdict(a: string, b: string, pABeatsB: number): string {
  if (Math.abs(pABeatsB - 0.5) < 0.05) return `${a} and ${b} are too close to call for you.`;
  const [winner, loser, share] = pABeatsB > 0.5 ? [a, b, pABeatsB] : [b, a, 1 - pABeatsB];
  return `${winner} comes out ahead for you more often than ${loser} (${inTen(share)}).`;
}

type BreakdownRow = { term: BreakdownTerm; value: number };

export function breakdownRows(b: Omit<Breakdown, "total">): BreakdownRow[] {
  const rows: BreakdownRow[] = [
    { term: "rent", value: b.rent },
    { term: "timeCost", value: b.timeCost },
    { term: "budgetPenalty", value: b.budgetPenalty },
    { term: "capPenalty", value: b.capPenalty },
    ...(Object.keys(b.features) as FeatureKey[]).map((term) => ({ term, value: b.features[term] })),
  ];
  return rows.filter((r) => Math.round(r.value) !== 0).sort((a, c) => Math.abs(c.value) - Math.abs(a.value));
}

export function comparisonRows(c: Comparison): BreakdownRow[] {
  return breakdownRows(c.diff);
}
