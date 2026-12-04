import { withAnchors } from "@tokyo/shared";
import type { AreaFeatures, ComputeAnchorTimes, Profile, ProfileResult } from "@tokyo/shared";

import type { AgentSession } from "./session.js";

const slug = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

/**
 * H15: anchor ids come from the label (else the station id), so reordering the list keeps them.
 * Ids given are kept; `taken` holds ids already in use, and a collision gets a `_2`, `_3` suffix.
 */
export function assignAnchorIds<T extends { id?: string; label: string; stationId?: string }>(
  anchors: readonly T[],
  taken: Iterable<string> = [],
): (T & { id: string })[] {
  const used = new Set(taken);
  for (const a of anchors) if (a.id) used.add(a.id);
  return anchors.map((a) => {
    if (a.id) return { ...a, id: a.id };
    const base = `anchor_${slug(a.label) || slug(a.stationId ?? "") || "place"}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${String(n)}`;
    used.add(id);
    return { ...a, id };
  });
}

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
