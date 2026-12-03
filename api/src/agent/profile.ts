import { withAnchors } from "@tokyo/shared";
import type { AreaFeatures, ComputeAnchorTimes, Profile, ProfileResult } from "@tokyo/shared";

import type { AgentSession } from "./session.js";

/**
 * Stores a profile on the session. An anchor we refuse is not part of the person's
 * profile: it is dropped before the engine sees it, so the stored and shown profile
 * never holds a place the system turned down. The refusal, with its real reason, is
 * returned instead. Throws when travel times cannot be computed; nothing is changed then.
 */
export async function applyProfile(
  session: AgentSession,
  profile: Profile,
  computeAnchorTimes: ComputeAnchorTimes,
  areas: readonly AreaFeatures[],
): Promise<ProfileResult> {
  const { times, refused } = await computeAnchorTimes(profile.anchors, areas as AreaFeatures[]);
  const refusedIds = new Set(refused.map((r) => r.anchorId));
  // A refused first anchor takes profile.commuteCap with it (withAnchors).
  const accepted: Profile = withAnchors(profile, (a) => !refusedIds.has(a.id));

  session.anchorTimes = times;
  const engineResult = session.engine.setProfile(accepted, times);
  return { ...engineResult, refusedAnchors: [...refused, ...engineResult.refusedAnchors] };
}
