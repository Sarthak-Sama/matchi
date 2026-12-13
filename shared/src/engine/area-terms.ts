import { dataGap } from "./features.js";
import { anchorCaps } from "./firm-limits.js";
import type { AreaContext, Profile } from "./types.js";

export function monthlyHours(oneWayMinutes: number, tripsPerWeek: number): number {
  return (52 / 12) * tripsPerWeek * ((2 * oneWayMinutes) / 60);
}

export interface AreaTerms {
  hours: Float64Array;
  overCap: Float64Array;
  overBudget: Float64Array;
  scorable: Uint8Array;
}

export function capHours(profile: Profile): (number | null)[] {
  const caps = anchorCaps(profile);
  return profile.anchors.map((anchor, m) => {
    const cap = caps[m];
    return cap ? monthlyHours(cap.value, anchor.tripsPerWeek) : null;
  });
}

export function travelHours(
  minutesPerAnchor: readonly number[],
  profile: Profile,
  caps: readonly (number | null)[],
): { hours: number; overCap: number } {
  let hours = 0;
  let overCap = 0;
  profile.anchors.forEach((anchor, m) => {
    const anchorHours = monthlyHours(minutesPerAnchor[m] ?? 0, anchor.tripsPerWeek);
    hours += anchorHours;
    const capHoursOfAnchor = caps[m];
    if (capHoursOfAnchor != null) overCap += Math.max(0, anchorHours - capHoursOfAnchor);
  });
  return { hours, overCap };
}

const termsCache = new WeakMap<AreaContext, WeakMap<Profile, AreaTerms>>();

export function areaTerms(ctx: AreaContext, profile: Profile): AreaTerms {
  let byProfile = termsCache.get(ctx);
  if (!byProfile) {
    byProfile = new WeakMap();
    termsCache.set(ctx, byProfile);
  }
  let terms = byProfile.get(profile);
  if (!terms) {
    terms = computeAreaTerms(ctx, profile);
    byProfile.set(profile, terms);
  }
  return terms;
}

function computeAreaTerms(ctx: AreaContext, profile: Profile): AreaTerms {
  const areaCount = ctx.areas.length;
  const hours = new Float64Array(areaCount);
  const overCap = new Float64Array(areaCount);
  const overBudget = new Float64Array(areaCount);
  const scorable = new Uint8Array(areaCount);
  const caps = capHours(profile);
  const budget = profile.budget?.value;
  const minutesPerAnchor: number[] = new Array(ctx.minutes.length).fill(0);
  for (let a = 0; a < areaCount; a++) {
    let isScorable = dataGap(ctx.areas[a]!) === null && Number.isFinite(ctx.rent[a]!);
    for (let m = 0; m < ctx.minutes.length; m++) {
      minutesPerAnchor[m] = ctx.minutes[m]![a]!;
      if (!Number.isFinite(minutesPerAnchor[m])) isScorable = false;
    }
    if (!isScorable) continue;
    scorable[a] = 1;
    const travel = travelHours(minutesPerAnchor, profile, caps);
    hours[a] = travel.hours;
    overCap[a] = travel.overCap;
    overBudget[a] = budget !== undefined ? Math.max(0, ctx.rent[a]! - budget) : 0;
  }
  return { hours, overCap, overBudget, scorable };
}
