import { AnchorSchema } from "@tokyo/shared";
import type { Anchor } from "@tokyo/shared";
import { z } from "zod";

import type { DbPool } from "../db.js";
import { rowsOf } from "../db.js";
import { omit } from "../lib/omit.js";
import { escapeLikeWildcards } from "../routes/lib/text-ranking.js";
import type { LookupRow } from "./area-lookup.js";
import { LOOKUP_PLACES_SQL, LOOKUP_STATIONS_SQL } from "./area-lookup.js";
import { assignAnchorIds } from "./profile.js";
import type { ToolFailure } from "./tool-result.js";
import { fail } from "./tool-result.js";

export const MAX_ANCHORS = 5;

/** Monthly rent budgets above this are rejected as a likely slip. */
export const BUDGET_CAP_YEN = 2_000_000;

export const ProfileAnchorInputSchema = AnchorSchema.extend({
  id: z.string().min(1).optional(),
  place: z.string().min(1).max(100).optional(),
});
export type AnchorInput = z.output<typeof ProfileAnchorInputSchema>;

export interface ResolvedPlace {
  from: string;
  station_id?: string;
  place_id?: string;
  name: { untrusted_text: { name_en: string | null; name_ja: string | null } };
}

export interface AnchorChanges {
  anchors?: AnchorInput[] | undefined;
  add_anchors?: AnchorInput[] | undefined;
  remove_anchor_ids?: string[] | undefined;
}

export interface AnchorUpdate {
  anchors: Anchor[];
  resolved: ResolvedPlace[];
}

export type ComposedAnchors = ({ ok: true } & AnchorUpdate) | ToolFailure;

type LocatedAnchors =
  { ok: true; anchors: Omit<AnchorInput, "place">[]; resolved: ResolvedPlace[] } | ToolFailure;

export function checkBudgetCap(budget: { value: number } | undefined): ToolFailure | null {
  if (budget === undefined || budget.value <= BUDGET_CAP_YEN) return null;
  return fail(
    "invalid_input",
    `A monthly budget above ${String(BUDGET_CAP_YEN)} yen is not accepted; check the figure with the person.`,
    { max_yen: BUDGET_CAP_YEN },
  );
}

/** The first station or place matching free text, as an anchor location. Null: no match. Throws when the search fails. */
async function resolvePlace(
  pool: DbPool,
  from: string,
): Promise<{ location: Pick<Anchor, "stationId" | "point">; resolved: ResolvedPlace } | null> {
  const like = escapeLikeWildcards(from);
  let rows = await rowsOf<LookupRow>(pool, LOOKUP_STATIONS_SQL, [like, 1]);
  if (rows.length === 0) rows = await rowsOf<LookupRow>(pool, LOOKUP_PLACES_SQL, [like, 1]);
  const row = rows[0];
  if (row === undefined) return null;
  const name = { untrusted_text: { name_en: row.nameEn, name_ja: row.nameJa } };
  if (row.kind === "poi") {
    return {
      location: { point: { lat: row.lat, lon: row.lon } },
      resolved: { from, place_id: row.id, name },
    };
  }
  return { location: { stationId: row.id }, resolved: { from, station_id: row.id, name } };
}

/** Replaces each anchor's `place` with the station id or point it resolves to. */
async function withLocations(
  pool: DbPool,
  anchors: readonly AnchorInput[],
): Promise<LocatedAnchors> {
  try {
    const looked = await Promise.all(
      anchors.map((a) => (a.place === undefined ? null : resolvePlace(pool, a.place))),
    );
    const missing = anchors.findIndex((a, i) => a.place !== undefined && looked[i] === null);
    if (missing >= 0) {
      return fail(
        "lookup_failed",
        `No station or place matches "${anchors[missing]!.place}"; try another spelling or the Japanese name.`,
      );
    }
    return {
      ok: true,
      anchors: anchors.map((a, i) => ({ ...omit(a, ["place"]), ...looked[i]?.location })),
      resolved: looked.flatMap((l) => (l === null ? [] : [l.resolved])),
    };
  } catch {
    return fail(
      "lookup_failed",
      "The place search could not be run; try again or use a station id from lookup.",
    );
  }
}

/** Replace, then remove, then add; added anchors get ids that do not collide with the ones kept. */
export async function composeAnchors(
  pool: DbPool,
  changes: AnchorChanges,
  current: readonly Anchor[],
): Promise<ComposedAnchors> {
  const replaced = changes.anchors ? await withLocations(pool, changes.anchors) : null;
  if (replaced && !replaced.ok) return replaced;
  const added = changes.add_anchors ? await withLocations(pool, changes.add_anchors) : null;
  if (added && !added.ok) return added;

  let kept: Anchor[] = replaced ? assignAnchorIds(replaced.anchors) : [...current];
  const unknown = (changes.remove_anchor_ids ?? []).filter((id) => !kept.some((a) => a.id === id));
  if (unknown.length > 0) {
    return fail("invalid_input", `No anchor with id ${unknown.join(", ")}.`, {
      anchor_ids: kept.map((a) => a.id),
    });
  }
  kept = kept.filter((a) => !changes.remove_anchor_ids?.includes(a.id));
  const anchors = [
    ...kept,
    ...(added
      ? assignAnchorIds(
          added.anchors,
          kept.map((a) => a.id),
        )
      : []),
  ];
  if (anchors.length > MAX_ANCHORS)
    return fail("invalid_input", `A profile holds at most ${String(MAX_ANCHORS)} anchors.`);
  return {
    ok: true,
    anchors,
    resolved: [...(replaced?.resolved ?? []), ...(added?.resolved ?? [])],
  };
}
