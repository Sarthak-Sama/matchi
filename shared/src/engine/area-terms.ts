import { dataGap } from "./features.js";
import { anchorCaps } from "./firm-limits.js";
import type { AreaContext, Profile } from "./types.js";

/** Hours per month for round trips: 52/12 * n * 2t / 60. */
export function monthlyHours(oneWayMinutes: number, tripsPerWeek: number): number {
  return (52 / 12) * tripsPerWeek * ((2 * oneWayMinutes) / 60);
}

/** Per-area travel and limit terms of U, from point estimates. */
export interface AreaTerms {
  /** Monthly hours across all anchors. */
  hours: Float64Array;
  /** Sum over capped anchors of [T_m(a) - T_C,m]+ in monthly hours; 0 with no cap. */
  overCap: Float64Array;
  /** [R(a) - B]+ in yen; 0 with no budget. */
  overBudget: Float64Array;
  /** 1 when U is defined: complete inputs, finite rent, finite minutes to every anchor. */
  scorable: Uint8Array;
}

/** Each anchor's cap minutes as monthly hours at that anchor's trips; null where uncapped. */
export function capHours(profile: Profile): (number | null)[] {
  const caps = anchorCaps(profile);
  return profile.anchors.map((anchor, m) => {
    const cap = caps[m];
    return cap ? monthlyHours(cap.value, anchor.tripsPerWeek) : null;
  });
}

/** Monthly hours across anchors and the summed cap excess, for one area given one-way minutes per anchor. */
export function travelHours(
  minutesPerAnchor: readonly number[],
  profile: Profile,
  caps: readonly (number | null)[],
): { hours: number; overCap: number } {
  let hours = 0;
  let overCap = 0;
  profile.anchors.forEach((anchor, m) => {
    const h = monthlyHours(minutesPerAnchor[m] ?? 0, anchor.tripsPerWeek);
    hours += h;
    const tc = caps[m];
    if (tc != null) overCap += Math.max(0, h - tc);
  });
  return { hours, overCap };
}

// Contexts and profiles are never mutated after they are built, so one result serves every caller.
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
  const n = ctx.areas.length;
  const hours = new Float64Array(n);
  const overCap = new Float64Array(n);
  const overBudget = new Float64Array(n);
  const scorable = new Uint8Array(n);
  const caps = capHours(profile);
  const B = profile.budget?.value;
  const mins: number[] = new Array(ctx.minutes.length).fill(0);
  for (let a = 0; a < n; a++) {
    let ok = dataGap(ctx.areas[a]!) === null && Number.isFinite(ctx.rent[a]!);
    for (let m = 0; m < ctx.minutes.length; m++) {
      mins[m] = ctx.minutes[m]![a]!;
      if (!Number.isFinite(mins[m])) ok = false;
    }
    if (!ok) continue;
    scorable[a] = 1;
    const t = travelHours(mins, profile, caps);
    hours[a] = t.hours;
    overCap[a] = t.overCap;
    overBudget[a] = B !== undefined ? Math.max(0, ctx.rent[a]! - B) : 0;
  }
  return { hours, overCap, overBudget, scorable };
}
