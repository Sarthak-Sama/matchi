import {
  amenityTradeoff,
  areaReaction,
  compareImportance,
  direction,
  household,
  magnitude,
  noPreference,
  pickFromSet,
  preferArea,
  rankAreas,
  rejectArea,
  timeTradeoff,
  tradeoffTrips,
  type KernelScope,
} from "./evidence-kernels.js";
import { chooseHome, rejectHome } from "./home-kernels.js";
import { saysHowMuchSaving } from "./home-priors.js";
import {
  RejectReasonSchema,
  SOURCE_EPSILON,
  type AreaContext,
  type Belief,
  type BoundLikelihood,
  type EngineError,
  type Evidence,
  type LoggedEvidence,
  type Profile,
  type UtilityMatrix,
} from "./types.js";

const BETA_SHARE = 0.04;
const TAU_SHARE = 0.01;
const SURPRISE_TWO_OUTCOME = 0.15;
const SURPRISE_AREA_REACTION = 0.1;
const SURPRISE_MAGNITUDE = 0.1;
const UNINFORMATIVE_LIKELIHOOD = 1;

export function clampUnit(value: number): number {
  if (value > 1) return 1;
  if (value > 0) return value;
  return 0;
}

export function evidenceAreas(evidence: Evidence): string[] {
  switch (evidence.type) {
    case "prefer_area":
      return [evidence.a, evidence.b];
    case "pick_from_set":
      return [evidence.chosen, ...evidence.set];
    case "reject_area":
      return [evidence.rejected, ...evidence.set];
    case "like_area":
    case "dislike_area":
    case "viewed_area":
      return [evidence.area];
    case "rank_areas":
      return evidence.ranked;
    default:
      return [];
  }
}

const invalid = (message: string): EngineError => ({ code: "invalid_evidence", message });

function validateAreas(
  evidence: Evidence,
  ctx: AreaContext,
  util: UtilityMatrix | undefined,
): EngineError | null {
  for (const id of evidenceAreas(evidence)) {
    const area = ctx.index.get(id);
    if (area === undefined) return { code: "unknown_area", message: `No area with id ${id}` };
    if (util && util.nSamples > 0 && !Number.isFinite(util.u[area]!)) {
      return invalid(`Area ${id} has missing data or is unreachable, so it cannot be scored`);
    }
  }
  return null;
}

function validateShape(evidence: Evidence, profile: Profile): EngineError | null {
  switch (evidence.type) {
    case "pick_from_set":
      return evidence.set.includes(evidence.chosen) ? null : invalid("chosen must be one of set");
    case "reject_area":
      return evidence.set.includes(evidence.rejected)
        ? null
        : invalid("rejected must be one of set");
    case "prefer_area":
      return evidence.a === evidence.b ? invalid("a and b must differ") : null;
    case "compare_importance":
      return evidence.more === evidence.less ? invalid("more and less must differ") : null;
    case "time_tradeoff":
      if (!(evidence.yen > 0) || !(evidence.minutes > 0)) {
        return invalid("yen and minutes must be positive");
      }
      if (tradeoffTrips(evidence, profile) === null) {
        return {
          code: "profile_incomplete",
          message: "time_tradeoff needs tripsPerWeek or a main anchor",
        };
      }
      return null;
    case "rank_areas":
      return new Set(evidence.ranked).size === evidence.ranked.length
        ? null
        : invalid("ranked areas must differ");
    case "household": {
      const statesNothing =
        evidence.kids === undefined && evidence.pets === undefined && evidence.car === undefined;
      return statesNothing ? invalid("household needs at least one of kids, pets, car") : null;
    }
    case "pick_style": {
      const shown = [...evidence.chosen, ...evidence.rejected];
      if (new Set(shown.map(({ photo }) => photo)).size !== shown.length) {
        return invalid("each photo can be chosen or rejected once");
      }
      const isEven = shown.every(({ z }) => z.length === shown[0]!.z.length);
      return isEven ? null : invalid("photos must be described in the same style numbers");
    }
    case "viewed_area":
      return evidence.source === "implicit"
        ? null
        : invalid("viewed_area is implicit evidence: its source must be 'implicit'");
    default:
      return null;
  }
}

export function validateEvidence(
  evidence: Evidence,
  ctx: AreaContext,
  profile: Profile,
  util?: UtilityMatrix,
): EngineError | null {
  return validateAreas(evidence, ctx, util) ?? validateShape(evidence, profile);
}

export function likelihood(
  evidence: Evidence,
  belief: Belief,
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
  out: Float64Array,
): void {
  const beta = (ctx.betaShare ?? BETA_SHARE) * belief.scale;
  const tau = (ctx.tauShare ?? TAU_SHARE) * belief.scale;
  const scope: KernelScope = { belief, util, ctx, profile, beta, tau, out };
  // Kernels return early without writing when the item cannot be scored: it stays uninformative.
  out.fill(UNINFORMATIVE_LIKELIHOOD);
  // Already in the prior the belief starts from.
  if (saysHowMuchSaving(evidence)) return;
  switch (evidence.type) {
    case "prefer_area":
      return preferArea(evidence, scope);
    case "pick_from_set":
      return pickFromSet(evidence, scope);
    case "reject_area":
      return rejectArea(evidence, scope);
    case "direction":
      return direction(evidence, scope);
    case "magnitude":
      return magnitude(evidence, scope);
    case "no_preference":
      return noPreference(evidence, scope);
    case "amenity_tradeoff":
      return amenityTradeoff(evidence, scope);
    case "household":
      return household(evidence, scope);
    case "rank_areas":
      return rankAreas(evidence, scope);
    case "compare_importance":
      return compareImportance(evidence, scope);
    case "time_tradeoff":
      return timeTradeoff(evidence, scope);
    case "like_area":
    case "dislike_area":
    case "viewed_area":
      return areaReaction(evidence, scope);
    case "choose_home":
      return chooseHome(evidence, scope);
    case "reject_home":
      return rejectHome(evidence, scope);
    // engine/homes fits taste from these and finds their conflicts. They say nothing about how much
    // looks matter.
    case "pick_style":
    case "style_word":
      return;
  }
}

export function bindLikelihood(
  util: UtilityMatrix,
  ctx: AreaContext,
  profile: Profile,
): BoundLikelihood {
  return (evidence, belief, out) => likelihood(evidence, belief, util, ctx, profile, out);
}

export function memoizeLikelihood(raw: BoundLikelihood): {
  likelihood: BoundLikelihood;
  retain(log: readonly LoggedEvidence[]): void;
} {
  const rows = new Map<string, Float64Array>();
  return {
    likelihood: (evidence, belief, out) => {
      const key = JSON.stringify(evidence);
      const row = rows.get(key);
      if (row) {
        out.set(row);
        return;
      }
      raw(evidence, belief, out);
      rows.set(key, Float64Array.from(out));
    },
    retain: (log) => {
      const live = new Set(log.map((item) => JSON.stringify(item)));
      for (const key of rows.keys()) if (!live.has(key)) rows.delete(key);
    },
  };
}

export function predictive(
  weights: Float64Array,
  likelihoods: Float64Array,
  epsilon = SOURCE_EPSILON.text,
): number {
  let p = 0;
  for (let i = 0; i < weights.length; i++) {
    p += weights[i]! * ((1 - epsilon) * clampUnit(likelihoods[i]!) + epsilon);
  }
  return p;
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

const distinctCount = (ids: readonly string[]): number => new Set(ids).size;

export function surpriseThreshold(evidence: Evidence): number {
  switch (evidence.type) {
    case "pick_from_set":
      return 0.5 / distinctCount(evidence.set);
    case "reject_area": {
      const options = distinctCount(evidence.set);
      return (0.5 * (options - 1)) / options;
    }
    case "rank_areas":
      return 0.5 / factorial(distinctCount(evidence.ranked));
    case "like_area":
    case "dislike_area":
      return SURPRISE_AREA_REACTION;
    case "magnitude":
      return SURPRISE_MAGNITUDE;
    case "choose_home":
      return 0.5 / (evidence.over.length + 1);
    case "reject_home": {
      const options = evidence.set.length + 1;
      const reasons = evidence.reason === undefined ? 1 : RejectReasonSchema.options.length;
      return (0.5 * (options - 1)) / (options * reasons);
    }
    case "no_preference":
    case "viewed_area":
    case "pick_style":
    case "style_word":
      return 0;
    default:
      return SURPRISE_TWO_OUTCOME;
  }
}
