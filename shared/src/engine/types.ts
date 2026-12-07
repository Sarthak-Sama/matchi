import { z } from "zod";

import type { FittedPriors } from "./priors.js";

export const FEATURE_KEYS = [
  "supermarkets",
  "dining",
  "konbini",
  "cuisine_variety",
  "late_night",
  "health",
  "green_space",
  "residential_calm",
  "road_rail_exposure",
  "bars",
  "dining_reach",
  "connectedness",
  "safety",
  "station_walk",
] as const;
export const FeatureKeySchema = z.enum(FEATURE_KEYS);
export type FeatureKey = z.infer<typeof FeatureKeySchema>;

/** Index order of the packed sample vector. affluence and appetite are latent factors already multiplied into c_T and the weights; the utility never reads them directly. */
export const PARAM_KEYS = [
  "c_t",
  ...FEATURE_KEYS,
  "lambda_b",
  "gamma",
  "affluence",
  "appetite",
] as const;
export const ParamKeySchema = z.enum(PARAM_KEYS);
export type ParamKey = z.infer<typeof ParamKeySchema>;
export const PARAM_COUNT = PARAM_KEYS.length;

export const ARCHETYPES = [
  "student",
  "young_professional",
  "couple",
  "family",
  "remote_worker",
] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export type FeatureSign = "positive" | "negative" | "either";
export interface FeatureDef {
  key: FeatureKey;
  label: string;
  columns: readonly NumericColumn[];
  h: number | null;
  sign: FeatureSign;
  derived?: (x: number, valueOf: (key: FeatureKey) => number) => number;
}

export interface AreaFeatures {
  locality_id: string;
  name_en: string | null;
  name_ja: string;
  ward_code: string;
  ward_name_en: string | null;
  ward_name_ja: string | null;
  lat: number;
  lon: number;
  rent_per_sqm_yen: number | null;
  management_fee_yen: number | null;
  land_price_used_fallback: boolean | null;
  land_value_yen_per_sqm: number | null;
  land_value_nearest_m: number | null;
  supermarket_count: number;
  restaurant_count: number;
  cafe_count: number;
  convenience_count: number;
  cuisine_variety_count: number;
  late_night_count: number;
  health_count: number;
  green_space_share: number;
  residential_zoning_share: number | null;
  road_rail_exposure_share: number | null;
  bar_count: number | null;
  line_count: number | null;
  reach_restaurant: number | null;
  nearest_station_walk_min: number | null;
  access_confidence: "high" | "medium" | "low" | null;
  population?: number | null;
  /** Earthquake risk rank 1 (safest) to 5. Shown on cards; the engine reads safety_score only. */
  quake_rank?: number | null;
  flood_share?: number | null;
  /** Reported offences per 1,000 residents. Shown on cards; never a utility input (inflated where few live). */
  crime_per_1k?: number | null;
  safety_score?: number | null;
  nearest_station_name_ja?: string | null;
  nearest_station_name_en?: string | null;
  rent_market_refs?: number | null;
  population_density_per_km2?: number | null;
  persons_per_household?: number | null;
  fire_rank?: number | null;
  daycare_count?: number | null;
  school_primary_count?: number | null;
  school_secondary_count?: number | null;
  hospital_count?: number | null;
  library_count?: number | null;
  gym_count?: number | null;
  /** Share of restaurants and bars with opening_hours in OSM; low means late_night_count is shaky. */
  late_night_coverage?: number | null;
  share_age_0_14?: number | null;
  share_age_20_39?: number | null;
  share_age_65_plus?: number | null;
  share_foreign?: number | null;
  slope_median_pct?: number | null;
  slope_p90_pct?: number | null;
  elevation_median_m?: number | null;
  relief_m?: number | null;
  building_median_year?: number | null;
  building_share_before_1981?: number | null;
  building_share_since_2001?: number | null;
}

export type NumericColumn = {
  [K in keyof AreaFeatures]-?: AreaFeatures[K] extends number | null | undefined ? K : never;
}[keyof AreaFeatures];

export const PeriodSchema = z.enum(["peak", "offpeak"]);
export type Period = z.infer<typeof PeriodSchema>;

/** Aligned with the `areas` array given to createEngine; NaN = unreachable from that anchor. */
export type AnchorTimes = Record<string, Float64Array | number[]>;
export type ComputeAnchorTimes = (
  anchors: readonly Anchor[],
  areas: readonly AreaFeatures[],
) => Promise<{ times: AnchorTimes; refused: RefusedAnchor[] }>;

export interface ModelParams {
  rentElasticity: number;
  layoutAreaSqm: Readonly<Record<string, number>>;
  rentClamp?: readonly [number, number];
  commuteError?: Readonly<Partial<Record<"high" | "medium" | "low", CommuteErrorBand>>>;
  rentSpreadByWard?: Readonly<Record<string, number>>;
  betaShare?: number;
  tauShare?: number;
  rentWardCorrelation?: number;
  travelAnchorCorrelation?: number;
  fittedPriors?: FittedPriors;
}

export interface CommuteErrorBand {
  n: number;
  meanErrorMinutes: number;
  maeMinutes: number;
  p90AbsErrorMinutes: number;
}

export interface EngineDefaults {
  samples: number;
  shortlistSize: number;
  stopRiskShare: number;
  maxQuestions: number;
  minEvoiShare: number;
  surpriseThreshold: number;
  sigmaRentNear: number;
  sigmaRentFar: number;
  travelNoiseShare: number;
  travelNoiseMinMinutes: number;
  essFloor: number;
}

export const LimitSchema = z.object({ value: z.number().positive(), firm: z.boolean() });
export type Limit = z.infer<typeof LimitSchema>;

export const AnchorSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  stationId: z.string().optional(),
  point: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tripsPerWeek: z.number().positive(),
  period: PeriodSchema.default("peak"),
  lateReturn: z.boolean().optional(),
  cap: LimitSchema.optional(),
});
export type Anchor = z.infer<typeof AnchorSchema>;

export const ProfileSchema = z.object({
  anchors: z.array(AnchorSchema).default([]),
  layout: z.string().optional(),
  budget: LimitSchema.optional(),
  /** One-way minutes to the main anchor (kept for older sessions; anchors[0].cap wins when both are set). */
  commuteCap: LimitSchema.optional(),
  enoughMultipliers: z.partialRecord(FeatureKeySchema, z.number().positive()).default({}),
});
export type Profile = z.infer<typeof ProfileSchema>;

export interface RefusedAnchor {
  anchorId: string;
  reason: "outside_coverage" | "no_station_within_1500m" | "unknown_station" | "no_times";
  message: string;
}
export interface ProfileResult {
  profile: Profile;
  refusedAnchors: RefusedAnchor[];
  feasibleCount: number;
  missing: ("anchor" | "trips_per_week" | "layout" | "budget")[];
}

export const StrengthSchema = z.enum(["weak", "normal", "strong"]);
export type Strength = z.infer<typeof StrengthSchema>;
export const STRENGTH_ALPHA: Readonly<Record<Strength, number>> = {
  weak: 0.5,
  normal: 1,
  strong: 1.5,
};

export const EvidenceSourceSchema = z.enum(["tap", "text", "implicit"]);
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;
/** Lapse rate epsilon per source: a tap is rarely a slip, a reading of free text more often is, a look at an area barely says anything. */
export const SOURCE_EPSILON: Readonly<Record<EvidenceSource, number>> = {
  tap: 0.02,
  text: 0.1,
  implicit: 0.3,
};

export const MagnitudeTierSchema = z.enum(["low", "medium", "high", "essential"]);
export type MagnitudeTier = z.infer<typeof MagnitudeTierSchema>;
export const MAGNITUDE_TIER_SHARE: Readonly<Record<MagnitudeTier, number>> = {
  low: 0.01,
  medium: 0.02,
  high: 0.04,
  essential: 0.08,
};

const modelEvidenceBase = {
  id: z.string().optional(),
  strength: StrengthSchema.default("normal"),
  quote: z.string().optional(),
};
const evidenceBase = {
  ...modelEvidenceBase,
  source: EvidenceSourceSchema.optional(),
  answersQuestion: z.boolean().optional(),
};
const areaId = z.string().min(1);

function evidenceMembers<B extends typeof modelEvidenceBase>(base: B) {
  return [
    z.object({ ...base, type: z.literal("prefer_area"), a: areaId, b: areaId }),
    z.object({
      ...base,
      type: z.literal("pick_from_set"),
      chosen: areaId,
      set: z.array(areaId).min(2),
    }),
    z.object({
      ...base,
      type: z.literal("reject_area"),
      rejected: areaId,
      set: z.array(areaId).min(2),
    }),
    z.object({
      ...base,
      type: z.literal("direction"),
      feature: FeatureKeySchema,
      sign: z.union([z.literal(1), z.literal(-1)]),
    }),
    z.object({
      ...base,
      type: z.literal("magnitude"),
      feature: FeatureKeySchema,
      tier: MagnitudeTierSchema,
    }),
    z.object({
      ...base,
      type: z.literal("compare_importance"),
      more: FeatureKeySchema,
      less: FeatureKeySchema,
    }),
    z.object({
      ...base,
      type: z.literal("time_tradeoff"),
      yen: z.number().positive(),
      minutes: z.number().positive(),
      accept: z.boolean(),
      tripsPerWeek: z.number().positive().optional(),
    }),
    z.object({ ...base, type: z.literal("like_area"), area: areaId }),
    z.object({ ...base, type: z.literal("dislike_area"), area: areaId }),
    z.object({ ...base, type: z.literal("no_preference"), feature: FeatureKeySchema }),
    z.object({
      ...base,
      type: z.literal("household"),
      kids: z.boolean().optional(),
      pets: z.boolean().optional(),
      car: z.boolean().optional(),
    }),
    z.object({
      ...base,
      type: z.literal("amenity_tradeoff"),
      feature: FeatureKeySchema,
      yen: z.number().positive(),
      accept: z.boolean(),
    }),
    z.object({ ...base, type: z.literal("rank_areas"), ranked: z.array(areaId).min(2).max(5) }),
  ] as const;
}
export const EvidenceSchema = z.discriminatedUnion("type", [
  ...evidenceMembers(evidenceBase),
  z.object({
    ...evidenceBase,
    type: z.literal("viewed_area"),
    area: areaId,
    seconds: z.number().positive(),
  }),
]);
export const ModelEvidenceSchema = z.discriminatedUnion("type", evidenceMembers(modelEvidenceBase));
export type Evidence = z.infer<typeof EvidenceSchema>;
export type EvidenceType = Evidence["type"];
export type LoggedEvidence = Evidence & { id: string };

export interface EngineError {
  code: "invalid_evidence" | "unknown_area" | "unknown_evidence_id" | "profile_incomplete";
  message: string;
}
export type ObserveResult =
  | { ok: true; id: string; predictive: number; surprising: boolean; conflictsWith?: string }
  | { ok: false; error: EngineError };

export interface Belief {
  n: number;
  theta: Float64Array;
  archetype: Uint8Array;
  weights: Float64Array;
  scale: number;
  rejuvenated?: boolean;
  essBeforeMove?: number;
  priors?: FittedPriors;
}
export interface ParamSummary {
  param: ParamKey;
  median: number;
  p10: number;
  p90: number;
  shareOfBudget: { median: number; p10: number; p90: number } | null;
}
export interface BeliefSummary {
  params: ParamSummary[];
  ess: number;
  lowConfidence: boolean;
  scale: number;
}

export interface Breakdown {
  rent: number;
  timeCost: number;
  features: Record<FeatureKey, number>;
  budgetPenalty: number;
  capPenalty: number;
  total: number;
}
export type BreakdownTerm = "rent" | "timeCost" | "budgetPenalty" | "capPenalty" | FeatureKey;

export interface AreaConfidence {
  rent: "near_price_point" | "distant_price_point" | "ward_fallback";
  landValueNearestM: number | null;
  access: "high" | "medium" | "low" | null;
  commuteBandMinutes: number;
  lateReturnNotCovered: boolean;
  imputed: FeatureKey[];
}
/** Crime relative to other areas (terciles of reported offences per 1,000 residents); never the raw rate. */
export type CrimeBand = "low" | "typical" | "high";
export interface AreaSafety {
  quakeRank: number | null;
  floodShare: number | null;
  crimeBand: CrimeBand | null;
}
export interface ShortlistItem {
  localityId: string;
  nameEn: string | null;
  nameJa: string;
  wardNameEn: string | null;
  lat: number;
  lon: number;
  nearestStation: { nameJa: string; nameEn: string | null } | null;
  safety: AreaSafety | null;
  rentYen: number;
  rentRange: [number, number];
  commuteMinutes: number | null;
  commuteRange: [number, number] | null;
  commuteMinutesByAnchor: Record<string, number | null>;
  monthlyTravelHours: number;
  pBest: number;
  regretYen: number;
  role: { param: ParamKey; direction: "higher" | "lower" } | null;
  breakdown: Breakdown;
  vsMedian: Breakdown;
  confidence: AreaConfidence;
  similarNearby?: string[];
}
export type NextQuestion =
  | { kind: "profile_fact"; missing: "anchor" | "trips_per_week" | "layout" | "budget" }
  | { kind: "pick_from_shortlist"; set: string[] }
  | { kind: "pair"; a: string; b: string; pABeatsB: number; evoiYen?: number }
  | { kind: "time_tradeoff"; yen: number; minutes: number; evoiYen: number }
  | { kind: "clarify_conflict"; itemId: string; conflictsWith: string };
export interface ExcludedSummary {
  uninhabited: number;
  nullRent: number;
  /** Always 0, because null lifestyle columns are imputed; kept so clients that sum the reasons still work. */
  nullLifestyle: number;
  missingAccess: number;
  disconnected: number;
  overBudgetFirm: number;
  overCommuteCapFirm: number;
}
export interface RelaxOption {
  limit: "budget" | "commute_cap";
  anchorId?: string;
  step: number;
  newValue: number;
  areasGained: number;
  yenGained: number;
  bestAfterYen: number | null;
  binding: boolean;
}
export interface Recommendation {
  shortlist: ShortlistItem[];
  feasibleCount: number;
  riskYen: number;
  shouldStop: boolean;
  stopReason: "risk_below_threshold" | "question_limit" | "nothing_left_to_learn" | null;
  nextQuestion: NextQuestion | null;
  excluded: ExcludedSummary;
  relax?: RelaxOption[];
  alternative?: { localityId: string; weight: number; param: ParamKey } | null;
  pareto: { cheapest: string | null; closest: string | null; balanced: string | null };
  ess: number;
  informationShare: number;
  priorDriven: boolean;
}

export type WhyNot =
  | { kind: "unknown_area"; localityId: string }
  | { kind: "is_top_pick"; localityId: string }
  | {
      kind: "fails_firm_limit";
      localityId: string;
      limit: "budget" | "commute_cap" | "uninhabited" | "null_rent" | "no_access" | "disconnected";
      /** When the estimate is within the limit but short of FIRM_LIMIT_CONFIDENCE: the extra margin needed (rent minus the highest rent that meets it, or minutes plus z_0.8 sd). */
      by: number;
      unit: "yen" | "minutes" | "none";
      anchorId?: string;
    }
  | { kind: "wins_for_some"; localityId: string; weight: number; param: ParamKey; ratio: number }
  | {
      kind: "needs_weight_change";
      localityId: string;
      term: BreakdownTerm;
      factor: number;
      gapYen: number;
      pWin: number;
    }
  | { kind: "dominated"; localityId: string; gapYen: number; pWin: number };

export interface Comparison {
  a: string;
  b: string;
  diff: Breakdown;
  pABeatsB: number;
}

export const SessionStateSchema = z.object({
  profile: ProfileSchema,
  evidence: z.array(EvidenceSchema),
  seed: z.number().int(),
  questionsAsked: z.number().int().nonnegative().default(0),
});
export type SessionState = z.infer<typeof SessionStateSchema>;

export interface AgentStateView {
  profile: Profile;
  evidence: LoggedEvidence[];
  belief: BeliefSummary;
  recommendation: Recommendation | null;
  riskYen: number | null;
  excluded: ExcludedSummary | null;
}
export interface GroundingFailure {
  figure: string;
  context: string;
}
export type AgentStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; result: unknown }
  | { type: "state"; state: AgentStateView }
  | { type: "grounding"; pass: boolean; failures: GroundingFailure[] }
  | { type: "done" }
  | { type: "error"; message: string; code?: string };

export const AgentStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("tool_call"), id: z.string(), name: z.string(), input: z.unknown() }),
  z.object({
    type: z.literal("tool_result"),
    id: z.string(),
    name: z.string(),
    ok: z.boolean(),
    result: z.unknown(),
  }),
  z.object({ type: z.literal("state"), state: z.custom<AgentStateView>() }),
  z.object({
    type: z.literal("grounding"),
    pass: z.boolean(),
    failures: z.array(z.object({ figure: z.string(), context: z.string() })),
  }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), message: z.string(), code: z.string().optional() }),
]);

export interface Rng {
  next(): number;
  normal(): number;
  lognormal(mu: number, sigma: number): number;
  int(n: number): number;
}
export type CreateRng = (seed: number) => Rng;

export interface AreaContext {
  areas: readonly AreaFeatures[];
  index: ReadonlyMap<string, number>;
  rent: Float64Array;
  minutes: Float64Array[];
  sat: Float64Array;
  sigmaRent: Float64Array;
  /** NaN = uncalibrated (use the fallback band). */
  commuteSigma: Float64Array;
  betaShare?: number;
  tauShare?: number;
  rentWardCorrelation?: number;
  travelAnchorCorrelation?: number;
  feasible: Uint8Array;
  imputed: Uint8Array;
  excluded: ExcludedSummary;
  scale: number;
}
export type Saturate = (x: number, h: number) => number;
export type FeatureTable = readonly FeatureDef[];
export type ModelledRent = (
  area: AreaFeatures,
  wardMedianLandValue: number | null,
  layoutAreaSqm: number,
  params: ModelParams,
) => number;
export type MonthlyHours = (oneWayMinutes: number, tripsPerWeek: number) => number;
export type BuildAreaContext = (
  areas: readonly AreaFeatures[],
  params: ModelParams,
  profile: Profile,
  anchorTimes: AnchorTimes,
) => AreaContext;

export interface SamplePriorOptions {
  n?: number;
  layoutSqm?: number;
  fitted?: FittedPriors;
}
export type SamplePrior = (scale: number, seed: number, options?: SamplePriorOptions) => Belief;
export type EffectiveSampleSize = (weights: Float64Array) => number;
export type Replay = (
  prior: Belief,
  log: readonly LoggedEvidence[],
  likelihood: BoundLikelihood,
  epsilon?: number,
) => Belief;
export type SummarizeBelief = (belief: Belief, essFloor?: number) => BeliefSummary;

/** `u` is NOISE-FREE: rent and travel-time noise exists only in `noisy`, one matrix over the candidate set C (top 40 feasible plus the greedy shortlist). */
export interface UtilityMatrix {
  u: Float32Array;
  nSamples: number;
  nAreas: number;
  noisy: {
    areaIdx: Int32Array;
    u: Float32Array;
  };
}
export type NoisyUtilities = (
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
  areaIdx: readonly number[],
) => UtilityMatrix["noisy"];
export type BuildUtilities = (
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
  seed: number,
) => UtilityMatrix;

export type Likelihood = (
  e: Evidence,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  out: Float64Array,
) => void;
export type BoundLikelihood = (e: Evidence, belief: Belief, out: Float64Array) => void;
export type Predictive = (
  weights: Float64Array,
  likelihoods: Float64Array,
  epsilon?: number,
) => number;
export type SurpriseThreshold = (e: Evidence) => number;

export type GreedyShortlist = (
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  k: number,
) => number[];
export type PBest = (
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
) => Float64Array;
export type RiskOfSet = (
  util: UtilityMatrix,
  weights: Float64Array,
  feasible: Uint8Array,
  set: readonly number[],
) => number;
export interface RecommendOptions {
  k: number;
  questionsAsked: number;
  defaults: EngineDefaults;
  log?: readonly Evidence[];
  priorWidths: Float64Array;
  conflict: { itemId: string; conflictsWith: string } | null;
}
export type Recommend = (
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  opts: RecommendOptions,
) => Recommendation;

export type BreakdownAt = (
  areaIdx: number,
  belief: Belief,
  ctx: AreaContext,
  profile: Profile,
) => Breakdown;
export type ExplainWhyNot = (
  localityId: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
) => WhyNot;
export type ExplainCompare = (
  a: string,
  b: string,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
) => Comparison;
export type ExplainRelax = (
  ctx: AreaContext,
  profile: Profile,
  belief: Belief,
  k: number,
) => RelaxOption[];

export interface Engine {
  /** Every anchor in p needs a vector in anchorTimes; one without is refused ('no_times') and ignored. */
  setProfile(p: Profile, anchorTimes: AnchorTimes): ProfileResult;
  observe(e: Evidence): ObserveResult;
  removeEvidence(id: string): void;
  recommend(k?: number): Recommendation;
  whyNot(localityId: string): WhyNot;
  relax(): RelaxOption[];
  compare(a: string, b: string): Comparison;
  beliefSummary(): BeliefSummary;
  snapshot(): SessionState;
  restore(s: SessionState, anchorTimes: AnchorTimes): void;
}
export type CreateEngine = (areas: AreaFeatures[], params: ModelParams, seed: number) => Engine;
