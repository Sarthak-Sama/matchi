import type { AreaContext, Limit, Profile } from "./types.js";

export const FIRM_LIMIT_CONFIDENCE = 0.8;
export const FIRM_LIMIT_Z = 0.8416212335729143;

const TRAVEL_NOISE_SHARE = 0.15;
const TRAVEL_NOISE_MIN_MINUTES = 3;

export function travelNoiseSd(
  ctx: Pick<AreaContext, "commuteSigma">,
  area: number,
  minutes: number,
): number {
  const calibrated = ctx.commuteSigma[area]!;
  if (Number.isFinite(calibrated)) return calibrated;
  return Math.max(TRAVEL_NOISE_MIN_MINUTES, TRAVEL_NOISE_SHARE * minutes);
}

export function normalCdfAbramowitzStegun(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export function pRentWithin(rent: number, budget: number, sigma: number): number {
  if (!(sigma > 0)) return rent <= budget ? 1 : 0;
  return normalCdfAbramowitzStegun((Math.log(budget / rent) + (sigma * sigma) / 2) / sigma);
}

function pMinutesWithin(minutes: number, cap: number, sd: number): number {
  if (!(sd > 0)) return minutes <= cap ? 1 : 0;
  return normalCdfAbramowitzStegun((cap - minutes) / sd);
}

export function firmBudgetMet(rent: number, budget: number, sigma: number): boolean {
  return pRentWithin(rent, budget, sigma) >= FIRM_LIMIT_CONFIDENCE;
}

export function firmCapMet(minutes: number, cap: number, sd: number): boolean {
  return pMinutesWithin(minutes, cap, sd) >= FIRM_LIMIT_CONFIDENCE;
}

export function anchorCaps(profile: Profile): (Limit | undefined)[] {
  return profile.anchors.map(
    (anchor, index) => anchor.cap ?? (index === 0 ? profile.commuteCap : undefined),
  );
}

export function withAnchorCap(profile: Profile, anchorIndex: number, cap: Limit): Profile {
  const usesLegacyCap =
    anchorIndex === 0 && profile.anchors[0]?.cap === undefined && profile.commuteCap !== undefined;
  if (usesLegacyCap) return { ...profile, commuteCap: cap };
  const anchors = profile.anchors.map((anchor, i) =>
    i === anchorIndex ? { ...anchor, cap } : anchor,
  );
  return { ...profile, anchors };
}

export function withAnchors(
  profile: Profile,
  keep: (anchor: Profile["anchors"][number]) => boolean,
): Profile {
  const anchors = profile.anchors.filter(keep);
  const first = profile.anchors[0];
  if (first === undefined || anchors[0] === first || profile.commuteCap === undefined) {
    return { ...profile, anchors };
  }
  const withoutLegacyCap: Profile = { ...profile, anchors };
  delete withoutLegacyCap.commuteCap;
  return withoutLegacyCap;
}

type LimitInputs = Pick<AreaContext, "rent" | "sigmaRent" | "minutes" | "commuteSigma">;

export function firmFailure(
  ctx: LimitInputs,
  profile: Profile,
  area: number,
): "overBudgetFirm" | "overCommuteCapFirm" | null {
  const budget = profile.budget;
  if (budget?.firm && !firmBudgetMet(ctx.rent[area]!, budget.value, ctx.sigmaRent[area]!)) {
    return "overBudgetFirm";
  }
  const caps = anchorCaps(profile);
  for (let m = 0; m < caps.length; m++) {
    const cap = caps[m];
    const minutes = ctx.minutes[m]?.[area];
    if (!cap?.firm || minutes === undefined) continue;
    if (!firmCapMet(minutes, cap.value, travelNoiseSd(ctx, area, minutes))) {
      return "overCommuteCapFirm";
    }
  }
  return null;
}
