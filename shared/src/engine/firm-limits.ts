import type { AreaContext, Limit, Profile } from "./types.js";

/** A firm limit holds when P(rent <= budget), or P(minutes <= cap) per anchor, is at least this. */
export const FIRM_LIMIT_CONFIDENCE = 0.8;
/** Phi^-1(FIRM_LIMIT_CONFIDENCE), for the margins whyNot reports. */
export const FIRM_LIMIT_Z = 0.8416212335729143;

const TRAVEL_NOISE_SHARE = 0.15;
const TRAVEL_NOISE_MIN_MINUTES = 3;

/** Sd of the commute estimate in minutes: the calibrated error for the area's access confidence, else max(3, 0.15 t). */
export function travelNoiseSd(
  ctx: Pick<AreaContext, "commuteSigma">,
  a: number,
  minutes: number,
): number {
  const calibrated = ctx.commuteSigma[a]!;
  if (Number.isFinite(calibrated)) return calibrated;
  return Math.max(TRAVEL_NOISE_MIN_MINUTES, TRAVEL_NOISE_SHARE * minutes);
}

/** Standard normal CDF via erf (Abramowitz-Stegun 7.1.26, abs error < 1.5e-7). */
function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * P(rent <= budget) under the mean-preserving lognormal the noisy utilities
 * draw from: R exp(sigma z - sigma^2 / 2) <= B. A point comparison when sigma is 0.
 */
export function pRentWithin(rent: number, budget: number, sigma: number): number {
  if (!(sigma > 0)) return rent <= budget ? 1 : 0;
  return normalCdf((Math.log(budget / rent) + (sigma * sigma) / 2) / sigma);
}

function pMinutesWithin(minutes: number, cap: number, sd: number): number {
  if (!(sd > 0)) return minutes <= cap ? 1 : 0;
  return normalCdf((cap - minutes) / sd);
}

export function firmBudgetMet(rent: number, budget: number, sigma: number): boolean {
  return pRentWithin(rent, budget, sigma) >= FIRM_LIMIT_CONFIDENCE;
}

export function firmCapMet(minutes: number, cap: number, sd: number): boolean {
  return pMinutesWithin(minutes, cap, sd) >= FIRM_LIMIT_CONFIDENCE;
}

/** The cap of each anchor, in profile.anchors order: its own cap, and for the main anchor profile.commuteCap when it has none. */
export function anchorCaps(profile: Profile): (Limit | undefined)[] {
  return profile.anchors.map(
    (anchor, m) => anchor.cap ?? (m === 0 ? profile.commuteCap : undefined),
  );
}

/** The profile with anchor m's cap replaced; the main anchor's legacy profile.commuteCap is updated in place of a missing anchor cap. */
export function withAnchorCap(profile: Profile, m: number, cap: Limit): Profile {
  if (m === 0 && profile.anchors[0]?.cap === undefined && profile.commuteCap !== undefined) {
    return { ...profile, commuteCap: cap };
  }
  return { ...profile, anchors: profile.anchors.map((a, i) => (i === m ? { ...a, cap } : a)) };
}

/**
 * The profile without the anchors `keep` rejects. profile.commuteCap belongs to
 * the first anchor, so it goes when that anchor goes; otherwise the next anchor
 * would move up and inherit a cap nobody set for it.
 */
export function withAnchors(
  profile: Profile,
  keep: (anchor: Profile["anchors"][number]) => boolean,
): Profile {
  const anchors = profile.anchors.filter(keep);
  const first = profile.anchors[0];
  if (first === undefined || anchors[0] === first || profile.commuteCap === undefined)
    return { ...profile, anchors };
  const out: Profile = { ...profile, anchors };
  delete out.commuteCap;
  return out;
}

type LimitInputs = Pick<AreaContext, "rent" | "sigmaRent" | "minutes" | "commuteSigma">;

/**
 * The firm limit a scorable area misses, or null. Reads only rent and minutes,
 * which no limit changes, so relax can test relaxed profiles against one context.
 */
export function firmFailure(
  ctx: LimitInputs,
  profile: Profile,
  a: number,
): "overBudgetFirm" | "overCommuteCapFirm" | null {
  const budget = profile.budget;
  if (budget?.firm && !firmBudgetMet(ctx.rent[a]!, budget.value, ctx.sigmaRent[a]!))
    return "overBudgetFirm";
  const caps = anchorCaps(profile);
  for (let m = 0; m < caps.length; m++) {
    const cap = caps[m];
    const t = ctx.minutes[m]?.[a];
    if (cap?.firm && t !== undefined && !firmCapMet(t, cap.value, travelNoiseSd(ctx, a, t)))
      return "overCommuteCapFirm";
  }
  return null;
}
