import type {
  AreaFeatures,
  BeliefSummary,
  Breakdown,
  Comparison,
  NextQuestion,
  Profile,
  Recommendation,
  RelaxOption,
  WhyNot,
} from "@tokyo/shared";

import { areaById } from "./feature-store.js";
import { evidenceSubject } from "./evidence-subject.js";
import type { ToolContext } from "./tool-types.js";
import { formatRouteFact } from "./route-facts.js";
import { formatAreaTransitFacts } from "./transit-facts.js";
import type { ShortlistFacts } from "./transit-facts.js";

export const roundRent = (yen: number): number => Math.round(yen / 1000) * 1000;
const roundToHundredYen = (yen: number): number => Math.round(yen / 100) * 100;
const roundMinutes = (minutes: number): number => Math.round(minutes);
export const toPercent = (p: number): number => Math.round(p * 100);
export const roundTo = (value: number, decimals: number): number => {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
};
const finiteOrNull = <T>(value: number | null | undefined, round: (n: number) => T): T | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : round(value);

export function optionalFields<T>(
  value: T | null | undefined | false,
  fields: (value: T) => Record<string, unknown>,
): Record<string, unknown> {
  return value ? fields(value) : {};
}

export function areaNames(
  area: AreaFeatures | undefined,
): { untrusted_text: Record<string, string | null> } | null {
  if (area === undefined) return null;
  return {
    untrusted_text: {
      name_en: area.name_en,
      name_ja: area.name_ja,
      ward_name_en: area.ward_name_en,
      ward_name_ja: area.ward_name_ja,
    },
  };
}

function areaRef(ctx: ToolContext, id: string): Record<string, unknown> {
  return { area_id: id, names: areaNames(areaById(ctx.features, id)) };
}

const refOrNull = (ctx: ToolContext, id: string | null) => (id === null ? null : areaRef(ctx, id));

function rentLabel(area: AreaFeatures | undefined): string {
  const refs = area?.rent_market_refs;
  if (refs === null || refs === undefined) return "modelled monthly rent from the housing survey";
  return `modelled from survey, adjusted to listings (${String(refs)} refs)`;
}

function formatBreakdown(b: Breakdown): Record<string, unknown> {
  const features: Record<string, number> = {};
  for (const [k, v] of Object.entries(b.features)) features[k] = roundToHundredYen(v);
  return {
    unit: "yen per month",
    label: "value at the mean of the belief; negative is a cost",
    rent: roundRent(b.rent),
    time_cost: roundToHundredYen(b.timeCost),
    features,
    budget_penalty: roundToHundredYen(b.budgetPenalty),
    cap_penalty: roundToHundredYen(b.capPenalty),
    total: roundToHundredYen(b.total),
  };
}

function formatBeliefParam(p: BeliefSummary["params"][number]): Record<string, unknown> {
  if (p.shareOfBudget) {
    return {
      param: p.param,
      unit: "percent of scale",
      label: "worth per month at the 10th, 50th and 90th percentile",
      p10: toPercent(p.shareOfBudget.p10),
      median: toPercent(p.shareOfBudget.median),
      p90: toPercent(p.shareOfBudget.p90),
    };
  }
  return {
    param: p.param,
    unit: "none",
    label: "10th, 50th and 90th percentile",
    p10: roundTo(p.p10, 2),
    median: roundTo(p.median, 2),
    p90: roundTo(p.p90, 2),
  };
}

export function formatBelief(belief: BeliefSummary): Record<string, unknown> {
  return {
    effective_samples: {
      value: Math.round(belief.ess),
      unit: "samples",
      label: "effective sample size",
    },
    low_confidence: belief.lowConfidence,
    scale_yen: roundRent(belief.scale),
    scale_label: "budget, or median modelled rent of reachable areas",
    params: belief.params.map(formatBeliefParam),
  };
}

function relaxStep(option: RelaxOption): Record<string, unknown> {
  if (option.limit === "budget")
    return { percent: toPercent(option.step), label: "budget raised by" };
  return { minutes: roundMinutes(option.step), label: "commute cap raised by" };
}

function relaxNewValue(option: RelaxOption): Record<string, unknown> {
  if (option.limit === "budget")
    return { yen: roundRent(option.newValue), label: "new monthly budget" };
  return { minutes: roundMinutes(option.newValue), label: "new one-way commute cap" };
}

function formatBestAfter(bestAfterYen: number | null): Record<string, unknown> | null {
  if (bestAfterYen === null) return null;
  return {
    yen: roundToHundredYen(bestAfterYen),
    label: "expected value per month of the best area after this change",
  };
}

export function formatRelax(options: readonly RelaxOption[]): Record<string, unknown>[] {
  return options.map((o) => ({
    limit: o.limit,
    step: relaxStep(o),
    new_value: relaxNewValue(o),
    areas_gained: { count: o.areasGained, unit: "areas", label: "areas that become feasible" },
    yen_gained: { yen: roundToHundredYen(o.yenGained), label: "expected gain in value per month" },
    best_after_yen: formatBestAfter(o.bestAfterYen),
    binding: o.binding,
  }));
}

function evidenceBrief(ctx: ToolContext, id: string): Record<string, unknown> {
  const item = ctx.session.engine.snapshot().evidence.find((e) => e.id === id);
  if (item === undefined) return { id };
  const { type, ...details } = evidenceSubject(item);
  return {
    id,
    type,
    strength: item.strength,
    details,
    ...optionalFields(item.quote, (quote) => ({ quote: { untrusted_text: quote } })),
  };
}

function formatQuestion(nq: NextQuestion | null, ctx: ToolContext): unknown {
  if (nq === null) return null;
  switch (nq.kind) {
    case "pair":
      return {
        kind: "pair",
        a: areaRef(ctx, nq.a),
        b: areaRef(ctx, nq.b),
        a_beats_b_percent: toPercent(nq.pABeatsB),
        a_beats_b_label: "chance the first area beats the second",
      };
    case "pick_from_shortlist":
      return { kind: "pick_from_shortlist", set: nq.set.map((id) => areaRef(ctx, id)) };
    case "clarify_conflict":
      return {
        kind: "clarify_conflict",
        label: "two of the person's statements pull against each other; ask which one holds",
        item: evidenceBrief(ctx, nq.itemId),
        conflicts_with: evidenceBrief(ctx, nq.conflictsWith),
      };
    default:
      return nq;
  }
}

function transitFields(facts: ShortlistFacts, localityId: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const routes = facts.routes.get(localityId);
  if (routes !== undefined && routes.length > 0)
    fields["commute_routes"] = routes.map(formatRouteFact);
  const transit = formatAreaTransitFacts(facts.areas.get(localityId));
  if (transit !== null) fields["transit"] = transit;
  return fields;
}

function formatCommuteRange(
  range: readonly [number, number] | null | undefined,
): Record<string, unknown> | null {
  if (!range) return null;
  return {
    low: roundMinutes(range[0]),
    high: roundMinutes(range[1]),
    label: "low and high ends of the likely one-way minutes to the main anchor",
  };
}

function similarNearbyFields(ids: readonly string[], ctx: ToolContext): Record<string, unknown> {
  if (ids.length === 0) return {};
  return {
    similar_nearby: ids.map((id) => areaRef(ctx, id)),
    similar_nearby_label: "alike and close, not on the shortlist",
  };
}

function formatShortlistItem(
  item: Recommendation["shortlist"][number],
  ctx: ToolContext,
  facts: ShortlistFacts,
): Record<string, unknown> {
  return {
    area_id: item.localityId,
    names: {
      untrusted_text: { name_en: item.nameEn, name_ja: item.nameJa, ward_name_en: item.wardNameEn },
    },
    rent_yen: roundRent(item.rentYen),
    rent_label: rentLabel(areaById(ctx.features, item.localityId)),
    rent_range_yen: {
      low: roundRent(item.rentRange[0]),
      high: roundRent(item.rentRange[1]),
      label: "low and high ends of the likely monthly rent",
    },
    commute_minutes: finiteOrNull(item.commuteMinutes, roundMinutes),
    commute_label: "estimated one-way minutes to the main anchor",
    commute_range_minutes: formatCommuteRange(item.commuteRange),
    commute_minutes_by_anchor: Object.entries(item.commuteMinutesByAnchor).map(
      ([anchorId, minutes]) => ({
        anchor_id: anchorId,
        minutes: finiteOrNull(minutes, roundMinutes),
        label: "estimated one-way minutes to this anchor",
      }),
    ),
    monthly_travel_hours: finiteOrNull(item.monthlyTravelHours, (hours) => roundTo(hours, 1)),
    monthly_travel_label: "estimated hours of travel per month",
    chance_best_percent: toPercent(item.pBest),
    chance_best_label: "chance this is the best area for you",
    regret_yen: roundToHundredYen(item.regretYen),
    regret_label: "expected yen per month lost if this is picked and is not best",
    role: item.role,
    breakdown: formatBreakdown(item.breakdown),
    vs_median: formatBreakdown(item.vsMedian),
    confidence: {
      rent: item.confidence.rent,
      access: item.confidence.access,
      commute_band_minutes: roundMinutes(item.confidence.commuteBandMinutes),
      commute_band_label: "plus or minus on the commute estimate",
      late_return_not_covered: item.confidence.lateReturnNotCovered,
      imputed: item.confidence.imputed,
      imputed_label: "features with no data for this area, filled in with a typical value",
    },
    ...similarNearbyFields(item.similarNearby ?? [], ctx),
    ...transitFields(facts, item.localityId),
  };
}

function dataSourceFields(sources: ToolContext["features"]["sources"]): Record<string, unknown> {
  if (!sources || Object.keys(sources).length === 0) return {};
  return { data_sources: sources };
}

function formatAlternative(
  alternative: NonNullable<Recommendation["alternative"]>,
  ctx: ToolContext,
): Record<string, unknown> {
  return {
    ...areaRef(ctx, alternative.localityId),
    param: alternative.param,
    weight_percent: toPercent(alternative.weight),
    weight_label: "share of the belief under which this area wins",
  };
}

export function formatRecommendation(
  rec: Recommendation,
  ctx: ToolContext,
  facts: ShortlistFacts,
): Record<string, unknown> {
  return {
    shortlist: rec.shortlist.map((item) => formatShortlistItem(item, ctx, facts)),
    feasible_count: {
      count: rec.feasibleCount,
      unit: "areas",
      label: "areas within your firm limits",
    },
    value_at_risk_yen: roundToHundredYen(rec.riskYen),
    value_at_risk_label: "expected yen per month lost by stopping now",
    should_stop: rec.shouldStop,
    stop_reason: rec.stopReason,
    next_question: formatQuestion(rec.nextQuestion, ctx),
    pareto: {
      cheapest: refOrNull(ctx, rec.pareto.cheapest),
      closest: refOrNull(ctx, rec.pareto.closest),
      balanced: refOrNull(ctx, rec.pareto.balanced),
      label: "other readings of the answer: lowest rent, shortest travel, best all-round value",
    },
    information_share_percent: toPercent(rec.informationShare),
    information_share_label: "how much the answers so far have narrowed down what the person wants",
    prior_driven: rec.priorDriven,
    ...optionalFields(rec.priorDriven, () => ({
      prior_driven_label:
        "the shortlist rests mostly on typical preferences, not on this person's answers",
    })),
    excluded: { ...rec.excluded, unit: "areas", label: "areas excluded, by first reason" },
    ...optionalFields(rec.relax, (relax) => ({ relax: formatRelax(relax) })),
    ...optionalFields(rec.alternative, (alternative) => ({
      alternative: formatAlternative(alternative, ctx),
    })),
    ...dataSourceFields(ctx.features.sources),
  };
}

type Limit = NonNullable<Profile["budget"]>;

function formatLimit(
  limit: Limit | null | undefined,
  unit: "minutes" | "yen",
  label: string,
): Record<string, unknown> | null {
  if (!limit) return null;
  return { [unit]: limit.value, firm: limit.firm, label };
}

export function formatProfile(p: Profile): Record<string, unknown> {
  return {
    anchors: p.anchors.map((a, i) => ({
      id: a.id,
      label: a.label,
      main: i === 0,
      station_id: a.stationId ?? null,
      point: a.point ?? null,
      trips_per_week: a.tripsPerWeek,
      period: a.period,
      late_return: a.lateReturn ?? false,
      cap: formatLimit(a.cap, "minutes", "one-way minutes to this anchor"),
    })),
    layout: p.layout ?? null,
    budget: p.budget?.rather
      ? { ...formatLimit(p.budget, "yen", "monthly rent budget"), rather_yen: p.budget.rather }
      : formatLimit(p.budget, "yen", "monthly rent budget"),
    commute_cap: formatLimit(p.commuteCap, "minutes", "one-way minutes to the main anchor"),
    enough_multipliers: p.enoughMultipliers,
  };
}

function roundedLimitGap(why: Extract<WhyNot, { kind: "fails_firm_limit" }>): number {
  switch (why.unit) {
    case "yen":
      return roundRent(why.by);
    case "minutes":
      return roundMinutes(why.by);
    case "none":
      return why.by;
  }
}

function factorLabel(term: string): string {
  if (term === "rent") {
    return "share of its rent that would remain if it were cheap enough to be the top pick";
  }
  return "multiplier on that term needed to make it the top pick";
}

function topPickGapFields(w: { gapYen: number; pWin: number }): Record<string, unknown> {
  return {
    gap_yen: roundToHundredYen(w.gapYen),
    gap_label: "yen per month behind the top pick",
    p_win_percent: toPercent(w.pWin),
    p_win_label: "chance this area beats the top pick",
  };
}

export function formatWhyNot(w: WhyNot, ctx: ToolContext): Record<string, unknown> {
  const base = areaRef(ctx, w.localityId);
  switch (w.kind) {
    case "unknown_area":
    case "is_top_pick":
      return { kind: w.kind, ...base };
    case "fails_firm_limit":
      return {
        kind: w.kind,
        ...base,
        limit: w.limit,
        by: roundedLimitGap(w),
        unit: w.unit,
        label: "amount by which the area misses the limit",
      };
    case "wins_for_some":
      return {
        kind: w.kind,
        ...base,
        param: w.param,
        weight_percent: toPercent(w.weight),
        weight_label: "share of the belief under which this area wins",
        ratio: roundTo(w.ratio, 1),
        ratio_label: "how far that parameter differs from your median",
      };
    case "needs_weight_change":
      return {
        kind: w.kind,
        ...base,
        term: w.term,
        factor: roundTo(w.factor, 1),
        factor_label: factorLabel(w.term),
        ...topPickGapFields(w),
      };
    case "dominated":
      return {
        kind: w.kind,
        ...base,
        ...topPickGapFields(w),
      };
  }
}

export function formatComparison(c: Comparison, ctx: ToolContext): Record<string, unknown> {
  return {
    a: areaRef(ctx, c.a),
    b: areaRef(ctx, c.b),
    diff: {
      ...formatBreakdown(c.diff),
      label: "first area minus second, yen per month at the mean of the belief",
    },
    a_beats_b_percent: toPercent(c.pABeatsB),
    a_beats_b_label: "chance the first area beats the second",
  };
}
