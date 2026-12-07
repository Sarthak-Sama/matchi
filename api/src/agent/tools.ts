import { FeatureKeySchema, LimitSchema, ModelEvidenceSchema, ProfileSchema } from "@tokyo/shared";
import type {
  AreaFeatures,
  BeliefSummary,
  Breakdown,
  Comparison,
  ComputeAnchorTimes,
  NextQuestion,
  Profile,
  ProfileResult,
  Recommendation,
  RelaxOption,
  WhyNot,
} from "@tokyo/shared";
import { z } from "zod";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import { escapeLikeWildcards } from "../routes/lib/text-ranking.js";
import {
  MAX_ANCHORS,
  ProfileAnchorInputSchema,
  checkBudgetCap,
  composeAnchors,
} from "./anchor-input.js";
import type { AnchorUpdate } from "./anchor-input.js";
import {
  LOOKUP_LIMIT,
  LOOKUP_PLACES_SQL,
  LOOKUP_STATIONS_SQL,
  areaById,
  areaNames,
  dailyLifeOf,
  findAreas,
  point,
} from "./area-lookup.js";
import type { LookupRow } from "./area-lookup.js";
import { evidenceSubject } from "./evidence-subject.js";
import type { FeatureStore } from "./feature-store.js";
import { observeItem, pendingState } from "./observe-evidence.js";
import { applyProfile } from "./profile.js";
import {
  finiteOrNull,
  roundHours,
  roundMinutes,
  roundRent,
  roundYen,
  toPercent,
} from "./rounding.js";
import type { AgentSession } from "./session.js";
import { guardAgentSql } from "./sql-guard.js";
import type { ToolResult } from "./tool-result.js";
import { fail, ok } from "./tool-result.js";
import type { ComputeRouteFacts, ShortlistFacts } from "./transit-facts.js";
import {
  areaTransitFacts,
  formatAreaTransitFacts,
  formatRouteFact,
  loadShortlistFacts,
} from "./transit-facts.js";

/** A pg Pool satisfies this; connect() is needed only by query_areas (on agentReadPool). */
export interface AgentPool extends DbPool {
  connect?: () => Promise<{
    query(text: string, params?: unknown[]): Promise<unknown>;
    release(): void;
  }>;
}

export interface ToolContext {
  session: AgentSession;
  features: Pick<FeatureStore, "areas" | "areaIndex" | "sources" | "aliases">;
  computeAnchorTimes: ComputeAnchorTimes;
  computeRouteFacts: ComputeRouteFacts;
  pool: AgentPool;
  queryAreasEnabled: boolean;
  /** Single-connection pool of the read-only agent role; without it query_areas is disabled. */
  agentReadPool?: AgentPool;
}

export const TOOL_NAMES = [
  "lookup",
  "set_profile",
  "observe",
  "remove_evidence",
  "recommend",
  "why_not",
  "relax",
  "compare",
  "query_areas",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Tools after which the harness makes sure a fresh recommend is in the turn. */
export const MUTATING_TOOLS: ReadonlySet<string> = new Set([
  "set_profile",
  "observe",
  "remove_evidence",
]);

interface ToolDef<S extends z.ZodType> {
  name: ToolName;
  description: string;
  schema: S;
  run(input: z.output<S>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

function areaRef(ctx: ToolContext, id: string): Record<string, unknown> {
  return { area_id: id, names: areaNames(areaById(ctx.features, id)) };
}

function rentLabel(area: AreaFeatures | undefined): string {
  const refs = area?.rent_market_refs;
  if (refs === null || refs === undefined) return "modelled monthly rent from the housing survey";
  return `modelled from survey, adjusted to listings (${String(refs)} refs)`;
}

function formatBreakdown(b: Breakdown): Record<string, unknown> {
  const features: Record<string, number> = {};
  for (const [k, v] of Object.entries(b.features)) features[k] = roundYen(v);
  return {
    unit: "yen per month",
    label: "value at the mean of the belief; negative is a cost",
    rent: roundRent(b.rent),
    time_cost: roundYen(b.timeCost),
    features,
    budget_penalty: roundYen(b.budgetPenalty),
    cap_penalty: roundYen(b.capPenalty),
    total: roundYen(b.total),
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
    params: belief.params.map((p) =>
      p.shareOfBudget
        ? {
            param: p.param,
            unit: "percent of scale",
            label: "worth per month at the 10th, 50th and 90th percentile",
            p10: toPercent(p.shareOfBudget.p10),
            median: toPercent(p.shareOfBudget.median),
            p90: toPercent(p.shareOfBudget.p90),
          }
        : {
            param: p.param,
            unit: "none",
            label: "10th, 50th and 90th percentile",
            p10: Math.round(p.p10 * 100) / 100,
            median: Math.round(p.median * 100) / 100,
            p90: Math.round(p.p90 * 100) / 100,
          },
    ),
  };
}

function formatRelax(options: readonly RelaxOption[]): Record<string, unknown>[] {
  return options.map((o) => ({
    limit: o.limit,
    step:
      o.limit === "budget"
        ? { percent: toPercent(o.step), label: "budget raised by" }
        : { minutes: roundMinutes(o.step), label: "commute cap raised by" },
    new_value:
      o.limit === "budget"
        ? { yen: roundRent(o.newValue), label: "new monthly budget" }
        : { minutes: roundMinutes(o.newValue), label: "new one-way commute cap" },
    areas_gained: { count: o.areasGained, unit: "areas", label: "areas that become feasible" },
    yen_gained: { yen: roundYen(o.yenGained), label: "expected gain in value per month" },
    best_after_yen:
      o.bestAfterYen === null
        ? null
        : {
            yen: roundYen(o.bestAfterYen),
            label: "expected value per month of the best area after this change",
          },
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
    ...(item.quote ? { quote: { untrusted_text: item.quote } } : {}),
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

const refOrNull = (ctx: ToolContext, id: string | null) => (id === null ? null : areaRef(ctx, id));

function transitFields(facts: ShortlistFacts, localityId: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const routes = facts.routes.get(localityId);
  if (routes !== undefined && routes.length > 0)
    fields["commute_routes"] = routes.map(formatRouteFact);
  const transit = formatAreaTransitFacts(facts.areas.get(localityId));
  if (transit !== null) fields["transit"] = transit;
  return fields;
}

function formatRecommendation(
  rec: Recommendation,
  ctx: ToolContext,
  facts: ShortlistFacts,
): Record<string, unknown> {
  const sources = ctx.features.sources;
  return {
    shortlist: rec.shortlist.map((item) => ({
      area_id: item.localityId,
      names: {
        untrusted_text: {
          name_en: item.nameEn,
          name_ja: item.nameJa,
          ward_name_en: item.wardNameEn,
        },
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
      commute_range_minutes: item.commuteRange
        ? {
            low: roundMinutes(item.commuteRange[0]),
            high: roundMinutes(item.commuteRange[1]),
            label: "low and high ends of the likely one-way minutes to the main anchor",
          }
        : null,
      commute_minutes_by_anchor: Object.entries(item.commuteMinutesByAnchor).map(
        ([anchorId, minutes]) => ({
          anchor_id: anchorId,
          minutes: finiteOrNull(minutes, roundMinutes),
          label: "estimated one-way minutes to this anchor",
        }),
      ),
      monthly_travel_hours: finiteOrNull(item.monthlyTravelHours, roundHours),
      monthly_travel_label: "estimated hours of travel per month",
      chance_best_percent: toPercent(item.pBest),
      chance_best_label: "chance this is the best area for you",
      regret_yen: roundYen(item.regretYen),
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
      ...(item.similarNearby?.length
        ? {
            similar_nearby: item.similarNearby.map((id) => areaRef(ctx, id)),
            similar_nearby_label: "alike and close, not on the shortlist",
          }
        : {}),
      ...transitFields(facts, item.localityId),
    })),
    feasible_count: {
      count: rec.feasibleCount,
      unit: "areas",
      label: "areas within your firm limits",
    },
    value_at_risk_yen: roundYen(rec.riskYen),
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
    ...(rec.priorDriven
      ? {
          prior_driven_label:
            "the shortlist rests mostly on typical preferences, not on this person's answers",
        }
      : {}),
    excluded: { ...rec.excluded, unit: "areas", label: "areas excluded, by first reason" },
    ...(rec.relax ? { relax: formatRelax(rec.relax) } : {}),
    ...(rec.alternative
      ? {
          alternative: {
            ...areaRef(ctx, rec.alternative.localityId),
            param: rec.alternative.param,
            weight_percent: toPercent(rec.alternative.weight),
            weight_label: "share of the belief under which this area wins",
          },
        }
      : {}),
    ...(Object.keys(sources).length > 0
      ? {
          data_sources: Object.fromEntries(
            Object.entries(sources).map(([feature, s]) => [
              feature,
              { source: s.source, vintage: s.vintage, confidence: s.confidence },
            ]),
          ),
        }
      : {}),
  };
}

function formatProfile(p: Profile): Record<string, unknown> {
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
      cap: a.cap
        ? { minutes: a.cap.value, firm: a.cap.firm, label: "one-way minutes to this anchor" }
        : null,
    })),
    layout: p.layout ?? null,
    budget: p.budget
      ? { yen: p.budget.value, firm: p.budget.firm, label: "monthly rent budget" }
      : null,
    commute_cap: p.commuteCap
      ? {
          minutes: p.commuteCap.value,
          firm: p.commuteCap.firm,
          label: "one-way minutes to the main anchor",
        }
      : null,
    enough_multipliers: p.enoughMultipliers,
  };
}

function roundMiss(by: number, unit: string): number {
  if (unit === "yen") return roundRent(by);
  if (unit === "minutes") return roundMinutes(by);
  return by;
}

function formatWhyNot(w: WhyNot, ctx: ToolContext): Record<string, unknown> {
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
        by: roundMiss(w.by, w.unit),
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
        ratio: Math.round(w.ratio * 10) / 10,
        ratio_label: "how far that parameter differs from your median",
      };
    case "needs_weight_change":
      return {
        kind: w.kind,
        ...base,
        term: w.term,
        factor: Math.round(w.factor * 10) / 10,
        factor_label:
          w.term === "rent"
            ? "share of its rent that would remain if it were cheap enough to be the top pick"
            : "multiplier on that term needed to make it the top pick",
        gap_yen: roundYen(w.gapYen),
        gap_label: "yen per month behind the top pick",
        p_win_percent: toPercent(w.pWin),
        p_win_label: "chance this area beats the top pick",
      };
    case "dominated":
      return {
        kind: w.kind,
        ...base,
        gap_yen: roundYen(w.gapYen),
        gap_label: "yen per month behind the top pick",
        p_win_percent: toPercent(w.pWin),
        p_win_label: "chance this area beats the top pick",
      };
  }
}

function formatComparison(c: Comparison, ctx: ToolContext): Record<string, unknown> {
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

const LOOKUP_FAILED = "The search could not be run; try again or use another kind.";

async function lookupAreas(ctx: ToolContext, query: string): Promise<ToolResult> {
  const found = await findAreas(ctx.pool, ctx.features, query);
  if (found === null) return fail("lookup_failed", LOOKUP_FAILED);
  const facts = await areaTransitFacts(
    ctx.pool,
    found.map(({ area }) => area.locality_id),
  );
  const matches = found.map(({ area, via }) => {
    const transit = formatAreaTransitFacts(facts.get(area.locality_id));
    return {
      area_id: area.locality_id,
      ward_code: area.ward_code,
      names: areaNames(area),
      point: point(area.lat, area.lon),
      ...dailyLifeOf(area),
      ...(via ? { matched_via: via } : {}),
      ...(transit ? { transit } : {}),
    };
  });
  return ok({ kind: "area", matches });
}

async function lookupStationsOrPlaces(
  ctx: ToolContext,
  kind: "station" | "place",
  query: string,
): Promise<ToolResult> {
  try {
    const sql = kind === "station" ? LOOKUP_STATIONS_SQL : LOOKUP_PLACES_SQL;
    const rows = await rowsOf<LookupRow>(ctx.pool, sql, [escapeLikeWildcards(query), LOOKUP_LIMIT]);
    const matches = rows.map((r) => ({
      kind: r.kind ?? "station",
      // A station id goes in anchor.stationId; a place goes in anchor.point.
      ...(r.kind === "poi" ? { place_id: r.id } : { station_id: r.id }),
      names: {
        untrusted_text: { name_en: r.nameEn, name_ja: r.nameJa, category: r.category ?? null },
      },
      point: point(r.lat, r.lon),
    }));
    return ok({ kind, matches });
  } catch {
    return fail("lookup_failed", LOOKUP_FAILED);
  }
}

const AreaIdSchema = z.string().min(1).max(100);

const SetProfileInputSchema = z
  .object({
    anchors: z.array(ProfileAnchorInputSchema).max(MAX_ANCHORS).optional(),
    add_anchors: z.array(ProfileAnchorInputSchema).max(MAX_ANCHORS).optional(),
    remove_anchor_ids: z.array(z.string().min(1)).max(MAX_ANCHORS).optional(),
    layout: z.string().min(1).optional(),
    budget: LimitSchema.optional(),
    commuteCap: LimitSchema.optional(),
    enoughMultipliers: z.partialRecord(FeatureKeySchema, z.number().positive()).optional(),
  })
  .strict();

function defineTools(layouts: () => readonly string[]) {
  const lookup: ToolDef<z.ZodType<{ kind: "area" | "station" | "place"; query: string }>> = {
    name: "lookup",
    description:
      "Find areas, stations or places by name (English or Japanese). Returns up to 5 matches with ids. " +
      "Every area id, station id or point used in other tools must come from here.",
    schema: z
      .object({ kind: z.enum(["area", "station", "place"]), query: z.string().min(1).max(100) })
      .strict(),
    run({ kind, query }, ctx) {
      return kind === "area" ? lookupAreas(ctx, query) : lookupStationsOrPlaces(ctx, kind, query);
    },
  };

  const setProfile: ToolDef<typeof SetProfileInputSchema> = {
    name: "set_profile",
    description:
      "Store facts about the person's life: anchors (places they travel to, each with a station id from lookup " +
      "or a point, trips per week, peak or offpeak, and an optional cap: one-way minutes to that anchor, firm or not), " +
      "layout, budget (monthly yen, firm or not, at most 2,000,000), commute cap (one-way minutes to the first anchor, " +
      "firm or not; same as the first anchor's cap), and per-feature 'enough' multipliers. Partial updates: " +
      "fields left out keep their value; anchors, when given, replace the list (the first is the main anchor); " +
      "add_anchors appends and remove_anchor_ids removes by id. An anchor may carry place (free text, English or " +
      "Japanese) instead of a station id or point: it is looked up for you and reported in resolved.",
    schema: SetProfileInputSchema,
    async run(input, ctx) {
      const engine = ctx.session.engine;
      const current = engine.snapshot().profile;
      if (input.layout !== undefined && !layouts().includes(input.layout)) {
        return fail("unknown_layout", `Unknown layout "${input.layout}".`, { allowed: layouts() });
      }
      const budgetFailure = checkBudgetCap(input.budget);
      if (budgetFailure !== null) return budgetFailure;
      let anchorUpdate: AnchorUpdate | null = null;
      if (input.anchors || input.add_anchors || input.remove_anchor_ids) {
        const composed = await composeAnchors(ctx.pool, input, current.anchors);
        if (!composed.ok) return composed;
        anchorUpdate = composed;
      }
      const merged = ProfileSchema.safeParse({
        ...current,
        ...(anchorUpdate ? { anchors: anchorUpdate.anchors } : {}),
        ...(input.layout !== undefined ? { layout: input.layout } : {}),
        ...(input.budget ? { budget: input.budget } : {}),
        ...(input.commuteCap ? { commuteCap: input.commuteCap } : {}),
        ...(input.enoughMultipliers
          ? { enoughMultipliers: { ...current.enoughMultipliers, ...input.enoughMultipliers } }
          : {}),
      });
      if (!merged.success)
        return fail("invalid_input", "The merged profile is not valid.", merged.error.issues);
      const profile = merged.data;

      let result: ProfileResult;
      try {
        result = await applyProfile(
          ctx.session,
          profile,
          ctx.computeAnchorTimes,
          ctx.features.areas,
        );
      } catch {
        return fail(
          "anchor_times_unavailable",
          "Travel times could not be computed right now; the profile was not changed.",
        );
      }
      return ok({
        profile: formatProfile(result.profile),
        refused_anchors: result.refusedAnchors,
        ...(anchorUpdate && anchorUpdate.resolved.length > 0
          ? { resolved: anchorUpdate.resolved }
          : {}),
        feasible_count: {
          count: result.feasibleCount,
          unit: "areas",
          label: "areas within your firm limits",
        },
        missing: result.missing,
      });
    },
  };

  // The model never sets source: ModelEvidenceSchema strips it and observeItem stamps 'text'.
  const observeSchema = z.object({ items: z.array(ModelEvidenceSchema).min(1).max(10) }).strict();
  const observe: ToolDef<typeof observeSchema> = {
    name: "observe",
    description:
      "Record what the person values as evidence items. Each item has a type, its fields, a strength " +
      "(weak for hedged remarks, strong only for explicit repeated statements) and the quote it came from. " +
      "Area ids must come from lookup or a tool result. Saying the same thing again strengthens the earlier item " +
      "(merged_with) instead of adding one.",
    schema: observeSchema,
    run({ items }, ctx) {
      const engine = ctx.session.engine;
      const pending = pendingState(engine);
      const results = items.map((item) => observeItem(engine, item, pending));
      const accepted = results.filter((r) => r["ok"] === true).length;
      return ok({
        items: results,
        accepted,
        rejected: results.length - accepted,
        merged: results.filter((r) => r["merged_with"] !== undefined).length,
      });
    },
  };

  const removeSchema = z.object({ id: z.string().min(1) }).strict();
  const removeEvidence: ToolDef<typeof removeSchema> = {
    name: "remove_evidence",
    description: "Remove one evidence item by id; the belief is replayed without it.",
    schema: removeSchema,
    run({ id }, ctx) {
      const engine = ctx.session.engine;
      if (!engine.snapshot().evidence.some((e) => e.id === id)) {
        return fail("unknown_evidence_id", `No evidence item "${id}" in this session.`);
      }
      engine.removeEvidence(id);
      return ok({ removed: id, belief: formatBelief(engine.beliefSummary()) });
    },
  };

  const recommendSchema = z.object({ k: z.number().int().min(1).max(10).optional() }).strict();
  const recommend: ToolDef<typeof recommendSchema> = {
    name: "recommend",
    description:
      "The shortlist with each area's chance of being best, regret, role, yen breakdown and confidence; value at " +
      "risk; should_stop; next_question; excluded counts. The only source of rankings.",
    schema: recommendSchema,
    async run({ k }, ctx) {
      let rec: Recommendation;
      try {
        rec = ctx.session.engine.recommend(k);
      } catch (err) {
        return fail(
          "profile_incomplete",
          err instanceof Error ? err.message : "No recommendation is possible yet.",
        );
      }
      const anchors = ctx.session.engine.snapshot().profile.anchors;
      const facts = await loadShortlistFacts(
        ctx,
        anchors,
        rec.shortlist.map((item) => item.localityId),
      );
      return ok(formatRecommendation(rec, ctx, facts));
    },
  };

  const whyNotSchema = z.object({ area_id: AreaIdSchema }).strict();
  const whyNot: ToolDef<typeof whyNotSchema> = {
    name: "why_not",
    description: "Explain why an area is not the top pick.",
    schema: whyNotSchema,
    run({ area_id }, ctx) {
      if (!ctx.features.areaIndex.has(area_id))
        return fail("unknown_area", `Unknown area "${area_id}"; use lookup.`);
      return ok(formatWhyNot(ctx.session.engine.whyNot(area_id), ctx));
    },
  };

  const relaxSchema = z.object({}).strict();
  const relax: ToolDef<typeof relaxSchema> = {
    name: "relax",
    description:
      "Per firm limit and step, how many areas and how much value relaxing it would gain.",
    schema: relaxSchema,
    run(_input, ctx) {
      return ok({ options: formatRelax(ctx.session.engine.relax()) });
    },
  };

  const compareSchema = z.object({ a: AreaIdSchema, b: AreaIdSchema }).strict();
  const compare: ToolDef<typeof compareSchema> = {
    name: "compare",
    description:
      "Term-by-term yen difference between two areas and the chance the first beats the second.",
    schema: compareSchema,
    run({ a, b }, ctx) {
      for (const id of [a, b]) {
        if (!ctx.features.areaIndex.has(id))
          return fail("unknown_area", `Unknown area "${id}"; use lookup.`);
      }
      if (a === b) return fail("same_area", "Compare needs two different areas.");
      return ok(formatComparison(ctx.session.engine.compare(a, b), ctx));
    },
  };

  const querySchema = z.object({ sql: z.string().min(1).max(4000) }).strict();
  const queryAreas: ToolDef<typeof querySchema> = {
    name: "query_areas",
    description:
      "One SQL SELECT (or WITH) against the agent schema, e.g. agent.area_features, for questions no other tool " +
      "answers. No semicolons or comments. Up to 50 rows. Text values come back as untrusted_text.",
    schema: querySchema,
    async run({ sql }, ctx) {
      const pool = ctx.agentReadPool;
      if (!ctx.queryAreasEnabled || pool?.connect === undefined) {
        return fail("disabled", "query_areas is turned off on this server.");
      }
      const guarded = guardAgentSql(sql);
      if (!guarded.ok) return fail("sql_rejected", guarded.reason, { guard_code: guarded.code });
      let client: Awaited<ReturnType<NonNullable<AgentPool["connect"]>>> | null = null;
      try {
        client = await pool.connect();
        await client.query("BEGIN READ ONLY");
        await client.query("SET LOCAL search_path = agent");
        await client.query("SET LOCAL statement_timeout = '5s'");
        const result = (await client.query(guarded.sql)) as { rows: Record<string, unknown>[] };
        const rows = result.rows.map((row) => {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row))
            out[k] = typeof v === "string" ? { untrusted_text: v } : v;
          return out;
        });
        return ok({
          row_count: rows.length,
          units_label: "see the column comments in the reference",
          rows,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 300) : "query failed";
        return fail("query_failed", message);
      } finally {
        if (client) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // The connection is released either way.
          }
          client.release();
        }
      }
    },
  };

  return [
    lookup,
    setProfile,
    observe,
    removeEvidence,
    recommend,
    whyNot,
    relax,
    compare,
    queryAreas,
  ] as ToolDef<z.ZodType>[];
}

export interface AgentTools {
  specs: { name: string; description: string; parameters: Record<string, unknown> }[];
  run(name: string, rawArguments: string | unknown, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * `layouts` lists the allowed layout ids. With `queryAreasEnabled: false` query_areas is not
 * offered to the model; it stays callable and answers "disabled".
 */
export function createAgentTools(
  layouts: () => readonly string[],
  options: { queryAreasEnabled?: boolean } = {},
): AgentTools {
  const defs = defineTools(layouts);
  const byName = new Map(defs.map((d) => [d.name as string, d]));
  const offered =
    options.queryAreasEnabled === false ? defs.filter((d) => d.name !== "query_areas") : defs;
  const specs = offered.map((d) => {
    const schema = z.toJSONSchema(d.schema, { io: "input", unrepresentable: "any" }) as Record<
      string,
      unknown
    >;
    delete schema["$schema"];
    return { name: d.name, description: d.description, parameters: schema };
  });
  return {
    specs,
    async run(name, rawArguments, ctx) {
      const def = byName.get(name);
      if (def === undefined)
        return fail("unknown_tool", `No tool named "${name}".`, { tools: TOOL_NAMES });
      let parsedJson: unknown = rawArguments;
      if (typeof rawArguments === "string") {
        try {
          parsedJson = rawArguments.trim() === "" ? {} : JSON.parse(rawArguments);
        } catch {
          return fail("invalid_input", "Arguments are not valid JSON.");
        }
      }
      const parsed = def.schema.safeParse(parsedJson);
      if (!parsed.success) {
        return fail(
          "invalid_input",
          "Input failed validation.",
          parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        );
      }
      try {
        return await def.run(parsed.data, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 300) : "The tool failed.";
        // Engine.compare throws Error{code:'unknown_area'} for ids it cannot use.
        const code = (err as { code?: unknown } | null)?.code;
        if (code === "unknown_area") return fail("unknown_area", message);
        return fail("engine_error", message);
      }
    },
  };
}
