import { AnchorSchema, FeatureKeySchema, LimitSchema, ProfileSchema } from "@tokyo/shared";
import type { Anchor, Profile, ProfileResult } from "@tokyo/shared";
import { z } from "zod";

import { omit } from "../lib/omit.js";
import { applyProfile, assignAnchorIds } from "./profile.js";
import { formatProfile, optionalFields } from "./tool-format.js";
import { resolvePlace } from "./tool-lookup.js";
import type { ResolvedPlace } from "./tool-lookup.js";
import { ToolFailure, ok } from "./tool-types.js";
import type { ToolContext, ToolDef } from "./tool-types.js";

const MAX_BUDGET_YEN = 2_000_000;
const MAX_ANCHORS = 5;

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
type SetProfileInput = z.output<typeof SetProfileInputSchema>;

async function withLocations(
  ctx: ToolContext,
  anchors: readonly AnchorInput[],
): Promise<{ anchors: Omit<AnchorInput, "place">[]; resolved: ResolvedPlace[] }> {
  let looked: Awaited<ReturnType<typeof resolvePlace>>[];
  try {
    looked = await Promise.all(
      anchors.map((a) => (a.place === undefined ? null : resolvePlace(ctx, a.place))),
    );
  } catch {
    throw new ToolFailure(
      "lookup_failed",
      "The place search could not be run; try again or use a station id from lookup.",
    );
  }
  const missing = anchors.findIndex((a, i) => a.place !== undefined && looked[i] === null);
  if (missing >= 0) {
    throw new ToolFailure(
      "lookup_failed",
      `No station or place matches "${anchors[missing]!.place}"; try another spelling or the Japanese name.`,
    );
  }
  return {
    anchors: anchors.map((a, i) => ({ ...omit(a, ["place"]), ...looked[i]?.location })),
    resolved: looked.flatMap((l) => (l === null ? [] : [l.resolved])),
  };
}

async function composeAnchors(
  ctx: ToolContext,
  input: { anchors?: AnchorInput[]; add_anchors?: AnchorInput[]; remove_anchor_ids?: string[] },
  current: readonly Anchor[],
): Promise<{ anchors: Anchor[]; resolved: ResolvedPlace[] }> {
  const replaced = input.anchors ? await withLocations(ctx, input.anchors) : null;
  const added = input.add_anchors ? await withLocations(ctx, input.add_anchors) : null;

  let kept: Anchor[] = replaced ? assignAnchorIds(replaced.anchors) : [...current];
  const unknown = (input.remove_anchor_ids ?? []).filter((id) => !kept.some((a) => a.id === id));
  if (unknown.length > 0) {
    throw new ToolFailure("invalid_input", `No anchor with id ${unknown.join(", ")}.`, {
      anchor_ids: kept.map((a) => a.id),
    });
  }
  kept = kept.filter((a) => !input.remove_anchor_ids?.includes(a.id));
  const keptIds = kept.map((a) => a.id);
  const addedAnchors = added ? assignAnchorIds(added.anchors, keptIds) : [];
  const anchors = [...kept, ...addedAnchors];
  if (anchors.length > MAX_ANCHORS) {
    throw new ToolFailure(
      "invalid_input",
      `A profile holds at most ${String(MAX_ANCHORS)} anchors.`,
    );
  }
  return { anchors, resolved: [...(replaced?.resolved ?? []), ...(added?.resolved ?? [])] };
}

function assertKnownLayout(layout: string | undefined, ctx: ToolContext): void {
  const layouts = Object.keys(ctx.features.params.layoutAreaSqm);
  if (layout !== undefined && !layouts.includes(layout)) {
    throw new ToolFailure("unknown_layout", `Unknown layout "${layout}".`, { allowed: layouts });
  }
}

function assertBudgetWithinCap(budget: SetProfileInput["budget"]): void {
  if (budget && budget.value > MAX_BUDGET_YEN) {
    throw new ToolFailure(
      "invalid_input",
      `A monthly budget above ${String(MAX_BUDGET_YEN)} yen is not accepted; check the figure with the person.`,
      { max_yen: MAX_BUDGET_YEN },
    );
  }
}

function candidateProfile(
  current: Profile,
  input: SetProfileInput,
  anchorUpdate: { anchors: Anchor[] } | null,
): Profile {
  const candidate = { ...current };
  if (anchorUpdate) candidate.anchors = anchorUpdate.anchors;
  if (input.layout !== undefined) candidate.layout = input.layout;
  if (input.budget) candidate.budget = input.budget;
  if (input.commuteCap) candidate.commuteCap = input.commuteCap;
  if (input.enoughMultipliers) {
    candidate.enoughMultipliers = { ...current.enoughMultipliers, ...input.enoughMultipliers };
  }
  return candidate;
}

export const setProfile: ToolDef<typeof SetProfileInputSchema> = {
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
    const current = ctx.session.engine.snapshot().profile;
    assertKnownLayout(input.layout, ctx);
    assertBudgetWithinCap(input.budget);

    const changesAnchors = input.anchors || input.add_anchors || input.remove_anchor_ids;
    const anchorUpdate = changesAnchors ? await composeAnchors(ctx, input, current.anchors) : null;

    const merged = ProfileSchema.safeParse(candidateProfile(current, input, anchorUpdate));
    if (!merged.success)
      throw new ToolFailure(
        "invalid_input",
        "The merged profile is not valid.",
        merged.error.issues,
      );

    let result: ProfileResult;
    try {
      result = await applyProfile(
        ctx.session,
        merged.data,
        ctx.computeAnchorTimes,
        ctx.features.areas,
      );
    } catch {
      throw new ToolFailure(
        "anchor_times_unavailable",
        "Travel times could not be computed right now; the profile was not changed.",
      );
    }
    const resolvedPlaces = anchorUpdate?.resolved ?? [];
    return ok({
      profile: formatProfile(result.profile),
      refused_anchors: result.refusedAnchors,
      ...optionalFields(resolvedPlaces.length > 0 && resolvedPlaces, (resolved) => ({ resolved })),
      feasible_count: {
        count: result.feasibleCount,
        unit: "areas",
        label: "areas within your firm limits",
      },
      missing: result.missing,
    });
  },
};
