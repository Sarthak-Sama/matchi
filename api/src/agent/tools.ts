// The nine agent tools: zod-validated input, compact rounded JSON out, and
// typed error results instead of exceptions (docs/plans/agent-harness-plan.md, "Tools").
import { AnchorSchema, areaProfileOf, FeatureKeySchema, LimitSchema, ModelEvidenceSchema, ProfileSchema } from "@tokyo/shared";
import type {
  Anchor,
  AreaFeatures,
  AreaProfile,
  BeliefSummary,
  Breakdown,
  ComputeAnchorTimes,
  Comparison,
  Engine,
  Evidence,
  LoggedEvidence,
  NextQuestion,
  Profile,
  ProfileResult,
  Recommendation,
  RelaxOption,
  Strength,
  WhyNot,
} from "@tokyo/shared";
import { z } from "zod";

import type { DbPool } from "../db.js";
import {
  escapeLikeWildcards,
  romanizedKey,
  similarityScoreSql,
  STATION_GROUP_MATCH_COLUMNS,
  textMatchSql,
} from "../routes/lib/text-ranking.js";
import type { FeatureStore } from "./feature-store.js";
import { applyProfile, assignAnchorIds } from "./profile.js";
import type { AgentSession } from "./session.js";
import { guardAgentSql } from "./sql-guard.js";
import type { ComputeRouteFacts } from "./transit-facts.js";
import { areaTransitFacts, formatAreaTransitFacts, formatRouteFact } from "./transit-facts.js";

// ---------- Context and result types ----------

/** A pg Pool satisfies this; connect() is needed only by query_areas (on agentReadPool). */
export interface AgentPool extends DbPool {
  connect?: () => Promise<{ query(text: string, params?: unknown[]): Promise<unknown>; release(): void }>;
}

export interface ToolContext {
  session: AgentSession;
  /** sources (D16) and aliases (D18) are optional so a partial store still works. */
  features: Pick<FeatureStore, "areas" | "areaIndex"> & Partial<Pick<FeatureStore, "sources" | "aliases">>;
  computeAnchorTimes: ComputeAnchorTimes;
  /** Transfers and lines of each shortlist commute (R9); without it recommend carries no route facts. */
  computeRouteFacts?: ComputeRouteFacts;
  pool: AgentPool;
  /** AGENT_QUERY_AREAS === "1". */
  queryAreasEnabled: boolean;
  /** Single-connection pool of the read-only agent role; without it query_areas is disabled. */
  agentReadPool?: AgentPool;
}

export type ToolErrorCode =
  | "invalid_input"
  | "unknown_tool"
  | "unknown_area"
  | "unknown_evidence_id"
  | "unknown_layout"
  | "same_area"
  | "profile_incomplete"
  | "anchor_times_unavailable"
  | "lookup_failed"
  | "engine_error"
  | "budget_exceeded"
  | "disabled"
  | "sql_rejected"
  | "query_failed";

export interface ToolError {
  code: ToolErrorCode;
  message: string;
  details?: unknown;
}

export type ToolResult = { ok: true; result: unknown } | { ok: false; error: ToolError };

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
export const MUTATING_TOOLS: ReadonlySet<string> = new Set(["set_profile", "observe", "remove_evidence"]);

interface ToolDef<S extends z.ZodType> {
  name: ToolName;
  description: string;
  schema: S;
  run(input: z.output<S>, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}

const fail = (code: ToolErrorCode, message: string, details?: unknown): ToolResult => ({
  ok: false,
  error: details === undefined ? { code, message } : { code, message, details },
});
const ok = (result: unknown): ToolResult => ({ ok: true, result });

// ---------- Rounding and labels ----------

/** Rent: nearest 1,000 yen. */
export const roundRent = (yen: number): number => Math.round(yen / 1000) * 1000;
/** Other yen amounts (regret, risk, breakdown terms): nearest 100 yen. */
export const roundYen = (yen: number): number => Math.round(yen / 100) * 100;
export const roundMinutes = (m: number): number => Math.round(m);
/** Probability in [0,1] to whole percent. */
export const toPercent = (p: number): number => Math.round(p * 100);
const roundHours = (h: number): number => Math.round(h * 10) / 10;
const finiteOrNull = <T>(v: number | null | undefined, f: (n: number) => T): T | null =>
  v === null || v === undefined || !Number.isFinite(v) ? null : f(v);

function areaNames(area: AreaFeatures | undefined): { untrusted_text: Record<string, string | null> } | null {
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

function areaById(ctx: ToolContext, id: string): AreaFeatures | undefined {
  const idx = ctx.features.areaIndex.get(id);
  return idx === undefined ? undefined : ctx.features.areas[idx];
}

function areaRef(ctx: ToolContext, id: string): Record<string, unknown> {
  return { area_id: id, names: areaNames(areaById(ctx, id)) };
}

/** D8: survey rent, scaled to listing references for the ward. */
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
    effective_samples: { value: Math.round(belief.ess), unit: "samples", label: "effective sample size" },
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
    step: o.limit === "budget" ? { percent: toPercent(o.step), label: "budget raised by" } : { minutes: roundMinutes(o.step), label: "commute cap raised by" },
    new_value:
      o.limit === "budget"
        ? { yen: roundRent(o.newValue), label: "new monthly budget" }
        : { minutes: roundMinutes(o.newValue), label: "new one-way commute cap" },
    areas_gained: { count: o.areasGained, unit: "areas", label: "areas that become feasible" },
    yen_gained: { yen: roundYen(o.yenGained), label: "expected gain in value per month" },
    best_after_yen:
      o.bestAfterYen === null
        ? null
        : { yen: roundYen(o.bestAfterYen), label: "expected value per month of the best area after this change" },
    binding: o.binding,
  }));
}

/** A logged item for the model: its type and fields, the person's words as untrusted_text. */
function evidenceBrief(ctx: ToolContext, id: string): Record<string, unknown> {
  const item = ctx.session.engine.snapshot().evidence.find((e) => e.id === id);
  if (item === undefined) return { id };
  const { type, strength, quote, ...rest } = item as LoggedEvidence & Record<string, unknown>;
  const fields = omit(rest as Record<string, unknown>, ["id", "source", "answersQuestion"]);
  return { id, type, strength, details: fields, ...(quote ? { quote: { untrusted_text: quote } } : {}) };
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

export function formatRecommendation(rec: Recommendation, ctx: ToolContext): Record<string, unknown> {
  const sources = ctx.features.sources;
  return {
    shortlist: rec.shortlist.map((item) => ({
      area_id: item.localityId,
      names: {
        untrusted_text: { name_en: item.nameEn, name_ja: item.nameJa, ward_name_en: item.wardNameEn },
      },
      rent_yen: roundRent(item.rentYen),
      rent_label: rentLabel(areaById(ctx, item.localityId)),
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
      commute_minutes_by_anchor: Object.entries(item.commuteMinutesByAnchor).map(([anchorId, minutes]) => ({
        anchor_id: anchorId,
        minutes: finiteOrNull(minutes, roundMinutes),
        label: "estimated one-way minutes to this anchor",
      })),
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
        ? { similar_nearby: item.similarNearby.map((id) => areaRef(ctx, id)), similar_nearby_label: "alike and close, not on the shortlist" }
        : {}),
    })),
    feasible_count: { count: rec.feasibleCount, unit: "areas", label: "areas within your firm limits" },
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
    ...(rec.priorDriven ? { prior_driven_label: "the shortlist rests mostly on typical preferences, not on this person's answers" } : {}),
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
    ...(sources && Object.keys(sources).length > 0
      ? {
          data_sources: Object.fromEntries(
            Object.entries(sources).map(([feature, s]) => [feature, { source: s.source, vintage: s.vintage, confidence: s.confidence }]),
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
      cap: a.cap ? { minutes: a.cap.value, firm: a.cap.firm, label: "one-way minutes to this anchor" } : null,
    })),
    layout: p.layout ?? null,
    budget: p.budget ? { yen: p.budget.value, firm: p.budget.firm, label: "monthly rent budget" } : null,
    commute_cap: p.commuteCap
      ? { minutes: p.commuteCap.value, firm: p.commuteCap.firm, label: "one-way minutes to the main anchor" }
      : null,
    enough_multipliers: p.enoughMultipliers,
  };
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
        by: w.unit === "yen" ? roundRent(w.by) : w.unit === "minutes" ? roundMinutes(w.by) : w.by,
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
    diff: { ...formatBreakdown(c.diff), label: "first area minus second, yen per month at the mean of the belief" },
    a_beats_b_percent: toPercent(c.pABeatsB),
    a_beats_b_label: "chance the first area beats the second",
  };
}

// ---------- Lookup SQL (same helpers and shape as routes/places.ts and routes/stations.ts) ----------

const LOOKUP_LIMIT = 5;

const LOOKUP_STATIONS_SQL = `
  SELECT
    sg.station_group_id AS id,
    sg.name_en AS "nameEn",
    sg.name_ja AS "nameJa",
    ST_Y(sg.point) AS lat,
    ST_X(sg.point) AS lon
  FROM public.station_groups sg
  WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
  ORDER BY ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} DESC, sg.name_en ASC
  LIMIT $2
`;

// Many neighbourhood names people use (下北沢, 自由が丘) are station names, not locality names: fall back to the
// localities containing or within 800 m of the best-matching station.
const STATION_AREAS_LIMIT = 3;
const STATION_AREAS_RADIUS_M = 800;
const LOOKUP_STATION_AREAS_SQL = `
  WITH best AS (
    SELECT sg.name_ja, sg.point
    FROM public.station_groups sg
    WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
    ORDER BY ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} DESC, sg.name_en ASC
    LIMIT 1
  )
  SELECT l.locality_id AS "localityId", best.name_ja AS "stationNameJa"
  FROM best
  JOIN public.localities l ON ST_DWithin(l.geom::geography, best.point::geography, ${STATION_AREAS_RADIUS_M})
  ORDER BY ST_Distance(l.geom::geography, best.point::geography), l.locality_id
  LIMIT $2
`;

const POI_MATCH_COLUMNS = { text: ["p.name", "p.name_en"], romanized: ["p.name_en"], arrays: ["p.aliases"] } as const;
const LOOKUP_PLACES_SQL = `
  SELECT kind, id, "nameEn", "nameJa", category, lat, lon
  FROM (
    SELECT 'station' AS kind, sg.station_group_id AS id, sg.name_en AS "nameEn", sg.name_ja AS "nameJa",
      NULL::text AS category, ST_Y(sg.point) AS lat, ST_X(sg.point) AS lon, 0 AS destination_priority,
      ${similarityScoreSql(STATION_GROUP_MATCH_COLUMNS, "$1")} AS score
    FROM public.station_groups sg
    WHERE ${textMatchSql(STATION_GROUP_MATCH_COLUMNS, "$1")}
    UNION ALL
    SELECT 'poi' AS kind, 'poi:' || p.id AS id, p.name_en AS "nameEn", p.name AS "nameJa",
      p.category AS category, ST_Y(p.point) AS lat, ST_X(p.point) AS lon,
      CASE WHEN p.category = 'landmark' THEN 0 ELSE 1 END AS destination_priority,
      ${similarityScoreSql(POI_MATCH_COLUMNS, "$1")} AS score
    FROM public.pois p
    WHERE COALESCE(p.name_en, p.name) IS NOT NULL AND ${textMatchSql(POI_MATCH_COLUMNS, "$1")}
  ) matches
  ORDER BY destination_priority ASC, score DESC, "nameEn" ASC
  LIMIT $2
`;

interface LookupRow {
  kind?: "station" | "poi";
  id: string;
  nameEn: string | null;
  nameJa: string | null;
  category?: string | null;
  lat: number;
  lon: number;
}

const point = (lat: number, lon: number) => ({
  lat: Math.round(lat * 1e5) / 1e5,
  lon: Math.round(lon * 1e5) / 1e5,
  label: "WGS84 degrees",
});

function landTrendFact(trend: NonNullable<AreaProfile["landTrend"]>): Record<string, unknown> {
  return {
    change_1y_pct: trend.change1yPct,
    change_5y_pct: trend.change5yPct,
    change_10y_pct: trend.change10yPct,
    survey_points: trend.pointCount,
    from: trend.fromNearbyPoints ? "nearest survey points outside the area" : "survey points inside the area",
    note: "median change of the official residential land price (MLIT 地価公示), not of rents or sale prices",
  };
}

/**
 * Daily-life counts and census figures of an area, so "are there daycares near X" can be answered and
 * grounded. Missing figures are left out, never shown as 0.
 */
function dailyLifeOf(a: AreaFeatures): {
  daily_life?: Record<string, unknown>;
  residents?: Record<string, number>;
  terrain?: Record<string, unknown>;
  building_age?: Record<string, unknown>;
  land_trend?: Record<string, unknown>;
} {
  const p = areaProfileOf(a);
  const count = (key: keyof typeof p.dailyLife) => p.dailyLife[key];
  const snake = {
    daycare: count("daycare"),
    school_primary: count("schoolPrimary"),
    school_secondary: count("schoolSecondary"),
    hospital: count("hospital"),
    library: count("library"),
    gym: count("gym"),
  };
  const counts = Object.fromEntries(Object.entries(snake).filter(([, v]) => v !== undefined));
  const residents = Object.fromEntries(
    Object.entries({
      density_per_km2: p.residents.densityPerKm2,
      persons_per_household: p.residents.personsPerHousehold,
      share_under_15: p.residents.shareUnder15,
      share_20_to_39: p.residents.share20to39,
      share_65_plus: p.residents.share65Plus,
      share_foreign: p.residents.shareForeign,
    }).filter(([, v]) => v !== undefined),
  ) as Record<string, number>;
  return {
    ...(Object.keys(counts).length > 0
      ? { daily_life: { ...counts, within: "about a 13-minute walk along streets from typical points in the area (OSM places, median over sample points)" } }
      : {}),
    ...(Object.keys(residents).length > 0 ? { residents } : {}),
    ...(p.terrain.hilliness !== undefined
      ? {
          terrain: {
            hilliness: p.terrain.hilliness,
            typical_slope_pct: p.terrain.slopeMedianPct,
            steepest_tenth_slope_pct: p.terrain.slopeP90Pct,
            elevation_m: p.terrain.elevationM,
            note: "slope of the land (GSI 5 m elevation model), not of a particular street; typical_slope_pct 3 means 3 m of rise per 100 m",
          },
        }
      : {}),
    ...(p.buildings.medianYearBuilt !== undefined
      ? {
          building_age: {
            level: "ward",
            median_year_built: p.buildings.medianYearBuilt,
            share_built_before_1981: p.buildings.shareBefore1981,
            share_built_since_2001: p.buildings.shareSince2001,
            note: "figure for the whole ward (2023 housing survey), the same for every area in it; not known per area",
          },
        }
      : {}),
    ...(p.landTrend !== undefined ? { land_trend: landTrendFact(p.landTrend) } : {}),
  };
}

function searchAreas(areas: readonly AreaFeatures[], query: string): AreaFeatures[] {
  const q = query.normalize("NFKC").toLowerCase();
  const qKey = romanizedKey(query);
  const fields = (a: AreaFeatures) =>
    [a.name_en, a.name_ja, a.ward_name_en, a.ward_name_ja].map((s) => (s ?? "").normalize("NFKC").toLowerCase());
  // English names also compare by romanized key; an empty key (Japanese-only query) must not match everything.
  const keyOf = (name: string | null | undefined) => (qKey === "" ? undefined : romanizedKey(name ?? ""));
  const scored: { area: AreaFeatures; score: number }[] = [];
  for (const area of areas) {
    const [en, ja, wardEn, wardJa] = fields(area);
    const enKey = keyOf(area.name_en);
    const wardEnKey = keyOf(area.ward_name_en);
    let score = -1;
    if (en === q || ja === q || enKey === qKey) score = 3;
    else if (en!.startsWith(q) || ja!.startsWith(q) || enKey?.startsWith(qKey)) score = 2;
    else if (en!.includes(q) || ja!.includes(q) || enKey?.includes(qKey)) score = 1;
    else if (wardEn!.includes(q) || wardJa!.includes(q) || wardEnKey?.includes(qKey)) score = 0;
    if (score >= 0) scored.push({ area, score });
  }
  scored.sort((a, b) => b.score - a.score || a.area.locality_id.localeCompare(b.area.locality_id));
  return scored.slice(0, LOOKUP_LIMIT).map((s) => s.area);
}

/**
 * The key of public.locality_aliases.alias_key. Same rule as aliasKey() in scripts/src/import-locality-aliases.ts
 * (copied: the API cannot import from scripts): romanizedKey for Latin text, else NFKC-lowercased letters and digits.
 */
const aliasKeyOf = (alias: string): string =>
  romanizedKey(alias) || alias.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function areasByAlias(ctx: ToolContext, query: string): { area: AreaFeatures; alias: string }[] {
  const key = aliasKeyOf(query);
  if (key === "") return [];
  const found = new Map<string, { area: AreaFeatures; alias: string }>();
  for (const row of ctx.features.aliases ?? []) {
    const area = row.aliasKey === key && !found.has(row.localityId) ? areaById(ctx, row.localityId) : undefined;
    if (area !== undefined) found.set(row.localityId, { area, alias: row.alias });
  }
  return [...found.values()].slice(0, LOOKUP_LIMIT);
}

interface ResolvedPlace {
  from: string;
  station_id?: string;
  place_id?: string;
  name: { untrusted_text: { name_en: string | null; name_ja: string | null } };
}

/** H7: the first station or place matching free text, as an anchor location. null: no match. Throws when the search fails. */
async function resolvePlace(
  ctx: ToolContext,
  from: string,
): Promise<{ location: Pick<Anchor, "stationId" | "point">; resolved: ResolvedPlace } | null> {
  const like = escapeLikeWildcards(from);
  let rows = ((await ctx.pool.query(LOOKUP_STATIONS_SQL, [like, 1])) as { rows: LookupRow[] }).rows;
  if (rows.length === 0) rows = ((await ctx.pool.query(LOOKUP_PLACES_SQL, [like, 1])) as { rows: LookupRow[] }).rows;
  const row = rows[0];
  if (row === undefined) return null;
  const name = { untrusted_text: { name_en: row.nameEn, name_ja: row.nameJa } };
  return row.kind === "poi"
    ? { location: { point: { lat: row.lat, lon: row.lon } }, resolved: { from, place_id: row.id, name } }
    : { location: { stationId: row.id }, resolved: { from, station_id: row.id, name } };
}

/** Localities around the station best matching `query`: empty when no station matches, null when the search itself failed. */
async function areasAroundStation(
  ctx: ToolContext,
  query: string,
): Promise<{ area: AreaFeatures; stationNameJa: string }[] | null> {
  try {
    const result = (await ctx.pool.query(LOOKUP_STATION_AREAS_SQL, [escapeLikeWildcards(query), STATION_AREAS_LIMIT])) as {
      rows: { localityId: string; stationNameJa: string }[];
    };
    return result.rows.flatMap((r) => {
      const area = areaById(ctx, r.localityId);
      return area === undefined ? [] : [{ area, stationNameJa: r.stationNameJa }];
    });
  } catch {
    return null;
  }
}

// ---------- Tool definitions ----------

const AreaIdSchema = z.string().min(1).max(100);

/** Monthly rent budgets above this are rejected as a likely slip (approved cap). */
const BUDGET_CAP_YEN = 2_000_000;
const MAX_ANCHORS = 5;

// `place` is free text (English or Japanese) that set_profile resolves to a station or place (H7).
const ProfileAnchorInputSchema = AnchorSchema.extend({
  id: z.string().min(1).optional(),
  place: z.string().min(1).max(100).optional(),
});
type AnchorInput = z.output<typeof ProfileAnchorInputSchema>;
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

/** Replaces each anchor's `place` with the station id or point it resolves to. */
async function withLocations(
  ctx: ToolContext,
  anchors: readonly AnchorInput[],
): Promise<{ anchors: Omit<AnchorInput, "place">[]; resolved: ResolvedPlace[] } | ToolResult> {
  try {
    const looked = await Promise.all(anchors.map((a) => (a.place === undefined ? null : resolvePlace(ctx, a.place))));
    const missing = anchors.findIndex((a, i) => a.place !== undefined && looked[i] === null);
    if (missing >= 0) {
      return fail("lookup_failed", `No station or place matches "${anchors[missing]!.place}"; try another spelling or the Japanese name.`);
    }
    return {
      anchors: anchors.map((a, i) => ({ ...omit(a, ["place"]), ...looked[i]?.location })),
      resolved: looked.flatMap((l) => (l === null ? [] : [l.resolved])),
    };
  } catch {
    return fail("lookup_failed", "The place search could not be run; try again or use a station id from lookup.");
  }
}

/** replace, remove, then add (H15); added anchors get ids that do not collide with the ones kept. */
async function composeAnchors(
  ctx: ToolContext,
  input: { anchors?: AnchorInput[]; add_anchors?: AnchorInput[]; remove_anchor_ids?: string[] },
  current: readonly Anchor[],
): Promise<{ anchors: Anchor[]; resolved: ResolvedPlace[] } | ToolResult> {
  const replaced = input.anchors ? await withLocations(ctx, input.anchors) : null;
  if (replaced && "ok" in replaced) return replaced;
  const added = input.add_anchors ? await withLocations(ctx, input.add_anchors) : null;
  if (added && "ok" in added) return added;

  let kept: Anchor[] = replaced ? assignAnchorIds(replaced.anchors) : [...current];
  const unknown = (input.remove_anchor_ids ?? []).filter((id) => !kept.some((a) => a.id === id));
  if (unknown.length > 0) {
    return fail("invalid_input", `No anchor with id ${unknown.join(", ")}.`, { anchor_ids: kept.map((a) => a.id) });
  }
  kept = kept.filter((a) => !input.remove_anchor_ids?.includes(a.id));
  const anchors = [...kept, ...(added ? assignAnchorIds(added.anchors, kept.map((a) => a.id)) : [])];
  if (anchors.length > MAX_ANCHORS) return fail("invalid_input", `A profile holds at most ${String(MAX_ANCHORS)} anchors.`);
  return { anchors, resolved: [...(replaced?.resolved ?? []), ...(added?.resolved ?? [])] };
}

// ---------- observe: merging repeats (H10) and the pending question (R12) ----------

type ModelEvidence = z.output<typeof ModelEvidenceSchema>;
const NEXT_STRENGTH: Record<Strength, Strength> = { weak: "normal", normal: "strong", strong: "strong" };

/** Items equal on this key are one statement said twice. null: the type is never merged. */
function mergeKey(e: Evidence): string | null {
  switch (e.type) {
    case "direction":
      return `direction|${e.feature}|${String(e.sign)}`;
    case "magnitude":
      return `magnitude|${e.feature}|${e.tier}`;
    case "no_preference":
      return `no_preference|${e.feature}`;
    case "compare_importance":
      return `compare_importance|${e.more}|${e.less}`;
    case "like_area":
    case "dislike_area":
      return `${e.type}|${e.area}`;
    case "household":
      return `household|${String(e.kids)}|${String(e.pets)}|${String(e.car)}`;
    default:
      return null;
  }
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  new Set(a).size === new Set(b).size && a.every((id) => b.includes(id));

/** What the person was last asked, and the cards they last saw. Read once, before the batch changes either. */
function pendingState(engine: Engine): { question: NextQuestion | null; shown: string[] | null } {
  try {
    const rec = engine.recommend();
    return { question: rec.nextQuestion, shown: rec.shortlist.map((s) => s.localityId) };
  } catch {
    return { question: null, shown: null };
  }
}

/** True when the item is the answer to the question the person was shown. A conflict question is answered by resolve-conflict, never by an item. */
function answersQuestion(item: ModelEvidence, q: NextQuestion | null): boolean {
  if (q === null) return false;
  switch (q.kind) {
    case "pair":
      return item.type === "prefer_area" && sameSet([item.a, item.b], [q.a, q.b]);
    case "pick_from_shortlist":
      return item.type === "pick_from_set" && sameSet(item.set, q.set);
    case "time_tradeoff":
      return item.type === "time_tradeoff";
    default:
      return false;
  }
}

function observeItem(engine: Engine, original: ModelEvidence, pending: ReturnType<typeof pendingState>): Record<string, unknown> {
  let item = original;
  let shownSet: string[] | undefined;
  // The set must be the cards the person saw, not what the model remembers.
  if (item.type === "pick_from_set" && pending.shown && pending.shown.length >= 2 && !sameSet(item.set, pending.shown)) {
    if (!pending.shown.includes(item.chosen)) {
      return {
        ok: false,
        type: item.type,
        error: { code: "invalid_evidence", message: "chosen must be one of the cards last shown.", shown: pending.shown },
      };
    }
    shownSet = pending.shown;
    item = { ...item, set: shownSet };
  }
  const key = mergeKey({ ...item, source: "text" });
  const existing = key === null ? undefined : engine.snapshot().evidence.find((e) => mergeKey(e) === key);
  const r = engine.observe(
    existing
      ? { ...existing, strength: NEXT_STRENGTH[existing.strength ?? "normal"] }
      : { ...item, source: "text", answersQuestion: answersQuestion(item, pending.question) },
  );
  if (!r.ok) return { ok: false, type: item.type, error: r.error };
  return {
    ok: true,
    id: r.id,
    type: item.type,
    how_expected_percent: toPercent(r.predictive),
    how_expected_label: "chance the current belief gave this answer",
    surprising: r.surprising,
    conflicts_with: r.conflictsWith ?? null,
    ...(existing ? { merged_with: existing.id, merged_label: "said before: the earlier item was strengthened, none added" } : {}),
    ...(shownSet ? { set_replaced_with: shownSet, set_replaced_label: "the set is the cards last shown" } : {}),
  };
}

/**
 * R9: adds, to each shortlist item, the transfers, lines and peak crowding of the commute to each anchor,
 * and for the area itself the crowding of its nearest lines and the latest train. A failure leaves the
 * recommendation as it was.
 */
async function withRouteFacts(
  formatted: Record<string, unknown>,
  rec: Recommendation,
  ctx: ToolContext,
): Promise<Record<string, unknown>> {
  const shortlist = formatted["shortlist"] as Record<string, unknown>[] | undefined;
  if (shortlist === undefined || shortlist.length === 0) return formatted;
  const ids = rec.shortlist.map((item) => item.localityId);
  try {
    const anchors = ctx.session.engine.snapshot().profile.anchors;
    const [routes, areaFacts] = await Promise.all([
      ctx.computeRouteFacts !== undefined && anchors.length > 0 ? ctx.computeRouteFacts(anchors, ids) : Promise.resolve(new Map()),
      areaTransitFacts(ctx.pool, ids),
    ]);
    return {
      ...formatted,
      shortlist: shortlist.map((entry, i) => {
        const id = ids[i];
        const route = id === undefined ? undefined : routes.get(id);
        const transit = id === undefined ? null : formatAreaTransitFacts(areaFacts.get(id));
        return {
          ...entry,
          ...(route !== undefined && route.length > 0 ? { commute_routes: route.map(formatRouteFact) } : {}),
          ...(transit !== null ? { transit } : {}),
        };
      }),
    };
  } catch {
    return formatted;
  }
}

function defineTools(layouts: () => readonly string[]) {
  const lookup: ToolDef<z.ZodType<{ kind: "area" | "station" | "place"; query: string }>> = {
    name: "lookup",
    description:
      "Find areas, stations or places by name (English or Japanese). Returns up to 5 matches with ids. " +
      "Every area id, station id or point used in other tools must come from here.",
    schema: z.object({ kind: z.enum(["area", "station", "place"]), query: z.string().min(1).max(100) }).strict(),
    async run({ kind, query }, ctx) {
      if (kind === "area") {
        const areaMatch = (a: AreaFeatures) => ({
          area_id: a.locality_id,
          ward_code: a.ward_code,
          names: areaNames(a),
          point: point(a.lat, a.lon),
          ...dailyLifeOf(a),
        });
        // R9/D12: peak crowding of the nearby lines and the latest train, left out where unknown.
        const withTransit = async (matches: Record<string, unknown>[]) => {
          const facts = await areaTransitFacts(ctx.pool, matches.map((m) => m["area_id"] as string));
          return matches.map((m) => {
            const transit = formatAreaTransitFacts(facts.get(m["area_id"] as string));
            return transit === null ? m : { ...m, transit };
          });
        };
        const byName = searchAreas(ctx.features.areas, query);
        if (byName.length > 0) return ok({ kind, matches: await withTransit(byName.map(areaMatch)) });
        const byAlias = areasByAlias(ctx, query);
        if (byAlias.length > 0) {
          return ok({
            kind,
            matches: await withTransit(byAlias.map(({ area, alias }) => ({ ...areaMatch(area), matched_via: { alias } }))),
          });
        }
        const viaStation = await areasAroundStation(ctx, query);
        if (viaStation === null) return fail("lookup_failed", "The search could not be run; try again or use another kind.");
        return ok({
          kind,
          matches: await withTransit(viaStation.map(({ area, stationNameJa }) => ({ ...areaMatch(area), matched_via: { station: stationNameJa } }))),
        });
      }
      try {
        const sql = kind === "station" ? LOOKUP_STATIONS_SQL : LOOKUP_PLACES_SQL;
        const result = (await ctx.pool.query(sql, [escapeLikeWildcards(query), LOOKUP_LIMIT])) as { rows: LookupRow[] };
        const matches = result.rows.map((r) => ({
          kind: r.kind ?? "station",
          // A station id goes in anchor.stationId; a place goes in anchor.point.
          ...(r.kind === "poi" ? { place_id: r.id } : { station_id: r.id }),
          names: { untrusted_text: { name_en: r.nameEn, name_ja: r.nameJa, category: r.category ?? null } },
          point: point(r.lat, r.lon),
        }));
        return ok({ kind, matches });
      } catch {
        return fail("lookup_failed", "The search could not be run; try again or use another kind.");
      }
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
      if (input.budget && input.budget.value > BUDGET_CAP_YEN) {
        return fail(
          "invalid_input",
          `A monthly budget above ${String(BUDGET_CAP_YEN)} yen is not accepted; check the figure with the person.`,
          { max_yen: BUDGET_CAP_YEN },
        );
      }
      let anchorUpdate: { anchors: Anchor[]; resolved: ResolvedPlace[] } | null = null;
      if (input.anchors || input.add_anchors || input.remove_anchor_ids) {
        const composed = await composeAnchors(ctx, input, current.anchors);
        if ("ok" in composed) return composed;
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
      if (!merged.success) return fail("invalid_input", "The merged profile is not valid.", merged.error.issues);
      const profile = merged.data;

      let result: ProfileResult;
      try {
        result = await applyProfile(ctx.session, profile, ctx.computeAnchorTimes, ctx.features.areas);
      } catch {
        return fail("anchor_times_unavailable", "Travel times could not be computed right now; the profile was not changed.");
      }
      return ok({
        profile: formatProfile(result.profile),
        refused_anchors: result.refusedAnchors,
        ...(anchorUpdate && anchorUpdate.resolved.length > 0 ? { resolved: anchorUpdate.resolved } : {}),
        feasible_count: { count: result.feasibleCount, unit: "areas", label: "areas within your firm limits" },
        missing: result.missing,
      });
    },
  };

  // The model never sets source: it is stripped here and stamped 'text' below (R4).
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
        return fail("profile_incomplete", err instanceof Error ? err.message : "No recommendation is possible yet.");
      }
      const formatted = formatRecommendation(rec, ctx);
      return ok(await withRouteFacts(formatted, rec, ctx));
    },
  };

  const whyNotSchema = z.object({ area_id: AreaIdSchema }).strict();
  const whyNot: ToolDef<typeof whyNotSchema> = {
    name: "why_not",
    description: "Explain why an area is not the top pick.",
    schema: whyNotSchema,
    run({ area_id }, ctx) {
      if (!ctx.features.areaIndex.has(area_id)) return fail("unknown_area", `Unknown area "${area_id}"; use lookup.`);
      return ok(formatWhyNot(ctx.session.engine.whyNot(area_id), ctx));
    },
  };

  const relaxSchema = z.object({}).strict();
  const relax: ToolDef<typeof relaxSchema> = {
    name: "relax",
    description: "Per firm limit and step, how many areas and how much value relaxing it would gain.",
    schema: relaxSchema,
    run(_input, ctx) {
      return ok({ options: formatRelax(ctx.session.engine.relax()) });
    },
  };

  const compareSchema = z.object({ a: AreaIdSchema, b: AreaIdSchema }).strict();
  const compare: ToolDef<typeof compareSchema> = {
    name: "compare",
    description: "Term-by-term yen difference between two areas and the chance the first beats the second.",
    schema: compareSchema,
    run({ a, b }, ctx) {
      for (const id of [a, b]) {
        if (!ctx.features.areaIndex.has(id)) return fail("unknown_area", `Unknown area "${id}"; use lookup.`);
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
          for (const [k, v] of Object.entries(row)) out[k] = typeof v === "string" ? { untrusted_text: v } : v;
          return out;
        });
        return ok({ row_count: rows.length, units_label: "see the column comments in the reference", rows });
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

  return [lookup, setProfile, observe, removeEvidence, recommend, whyNot, relax, compare, queryAreas] as ToolDef<z.ZodType>[];
}

export interface AgentTools {
  specs: { name: string; description: string; parameters: Record<string, unknown> }[];
  run(name: string, rawArguments: string | unknown, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * `layouts`: allowed layout ids (ModelParams.layoutAreaSqm keys). With
 * `queryAreasEnabled: false`, query_areas is not offered to the model (it stays
 * callable and answers "disabled"). Defaults to enabled; callers pass false
 * when there is no agent read pool.
 */
export function createAgentTools(layouts: () => readonly string[], options: { queryAreasEnabled?: boolean } = {}): AgentTools {
  const defs = defineTools(layouts);
  const byName = new Map(defs.map((d) => [d.name as string, d]));
  const offered = options.queryAreasEnabled === false ? defs.filter((d) => d.name !== "query_areas") : defs;
  const specs = offered.map((d) => {
    const schema = z.toJSONSchema(d.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete schema["$schema"];
    return { name: d.name, description: d.description, parameters: schema };
  });
  return {
    specs,
    async run(name, rawArguments, ctx) {
      const def = byName.get(name);
      if (def === undefined) return fail("unknown_tool", `No tool named "${name}".`, { tools: TOOL_NAMES });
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

/** A copy of `obj` without `keys`. */
function omit<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !(keys as readonly PropertyKey[]).includes(k))) as Omit<T, K>;
}
