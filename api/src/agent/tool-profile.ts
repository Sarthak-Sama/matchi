import { AnchorSchema, FeatureKeySchema, LimitSchema, ProfileSchema } from "@tokyo/shared";
import type { Anchor, Party, Profile, ProfileResult } from "@tokyo/shared";
import { z } from "zod";

import { omit } from "../lib/omit.js";
import { resolveDestination } from "./destinations.js";
import type { FoundDestination } from "./destinations.js";
import { HomeInputSchema, inBasisOf, mergeHomeWants, spreadTrips } from "./home-wants.js";
import type { HomeInput } from "./home-wants.js";
import { LimitInputSchema, settleLimit } from "./limits.js";
import { applyProfile, assignAnchorIds } from "./profile.js";
import { formatProfile, optionalFields } from "./tool-format.js";
import { formatHomeWants } from "./tool-format-homes.js";
import { ToolFailure, ok } from "./tool-types.js";
import type { ToolContext, ToolDef } from "./tool-types.js";

const MAX_BUDGET_YEN = 2_000_000;
const MAX_ANCHORS = 5;
// Six friends with two shared destinations: each trip is stored once per person.
const MAX_HOME_ANCHORS = 12;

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

interface AnchorRules {
  max: number;
  // With this, a place nobody knows is left out and reported, and the rest is still stored.
  notFound?: string[];
}
const AREA_RULES: AnchorRules = { max: MAX_ANCHORS };

const reportOf = ({ resolved, takenAs }: FoundDestination) => ({
  ...resolved,
  ...optionalFields(takenAs, (used) => ({ taken_as: used })),
});

async function withLocations(
  ctx: ToolContext,
  given: readonly AnchorInput[],
  { notFound }: AnchorRules,
): Promise<{ anchors: Omit<AnchorInput, "place">[]; resolved: FoundDestination[] }> {
  let anchors = given;
  let looked: (FoundDestination | null)[];
  try {
    looked = await Promise.all(
      anchors.map((a) => (a.place === undefined ? null : resolveDestination(ctx, a.place))),
    );
  } catch {
    throw new ToolFailure(
      "lookup_failed",
      "The place search could not be run; try again or use a station id from lookup.",
    );
  }
  if (notFound) {
    const isFound = anchors.map((a, i) => a.place === undefined || looked[i] !== null);
    notFound.push(...anchors.flatMap((a, i) => (isFound[i] ? [] : [a.place!])));
    anchors = anchors.filter((_, i) => isFound[i]);
    looked = looked.filter((_, i) => isFound[i]);
  }
  const missing = anchors.findIndex((a, i) => a.place !== undefined && looked[i] === null);
  if (missing >= 0) {
    throw new ToolFailure(
      "lookup_failed",
      `Nothing is surely called "${anchors[missing]!.place}". Tell the person it was not found and ask for the nearest station.`,
    );
  }
  return {
    anchors: anchors.map((a, i) => ({ ...omit(a, ["place"]), ...looked[i]?.location })),
    resolved: looked.flatMap((l) => l ?? []),
  };
}

async function composeAnchors(
  ctx: ToolContext,
  input: { anchors?: AnchorInput[]; add_anchors?: AnchorInput[]; remove_anchor_ids?: string[] },
  current: readonly Anchor[],
  rules = AREA_RULES,
): Promise<{ anchors: Anchor[]; resolved: FoundDestination[] }> {
  const replaced = input.anchors ? await withLocations(ctx, input.anchors, rules) : null;
  const added = input.add_anchors ? await withLocations(ctx, input.add_anchors, rules) : null;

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
  if (anchors.length > rules.max) {
    throw new ToolFailure("invalid_input", `A profile holds at most ${String(rules.max)} anchors.`);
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
  input: Omit<SetProfileInput, "budget"> & Pick<Profile, "budget">,
  anchorUpdate: { anchors: Anchor[] } | null,
): Profile {
  const candidate = { ...current };
  if (anchorUpdate) candidate.anchors = anchorUpdate.anchors;
  if (input.layout !== undefined) candidate.layout = input.layout;
  if (input.budget) {
    const { rather, ...most } = input.budget;
    candidate.budget = rather !== undefined && rather < most.value ? { ...most, rather } : most;
  }
  if (input.commuteCap) candidate.commuteCap = input.commuteCap;
  if (input.enoughMultipliers) {
    candidate.enoughMultipliers = { ...current.enoughMultipliers, ...input.enoughMultipliers };
  }
  return candidate;
}

async function storeProfile(ctx: ToolContext, candidate: Profile): Promise<ProfileResult> {
  const merged = ProfileSchema.safeParse(candidate);
  if (!merged.success)
    throw new ToolFailure("invalid_input", "The merged profile is not valid.", merged.error.issues);
  try {
    return await applyProfile(ctx.session, merged.data, ctx.computeAnchorTimes, ctx.features.areas);
  } catch {
    throw new ToolFailure(
      "anchor_times_unavailable",
      "Travel times could not be computed right now; the profile was not changed.",
    );
  }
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

    const result = await storeProfile(ctx, candidateProfile(current, input, anchorUpdate));
    const resolvedPlaces = anchorUpdate?.resolved ?? [];
    return ok({
      profile: formatProfile(result.profile),
      refused_anchors: result.refusedAnchors,
      ...optionalFields(resolvedPlaces.length > 0 && resolvedPlaces, (places) => ({
        resolved: places.map(reportOf),
      })),
      feasible_count: {
        count: result.feasibleCount,
        unit: "areas",
        label: "areas within your firm limits",
      },
      missing: result.missing,
    });
  },
};

// The same tool while home search is on: it also takes what the person wants from a home.

const DEFAULT_TRIPS_PER_WEEK = 5;

const HomeAnchorInputSchema = ProfileAnchorInputSchema.extend({
  tripsPerWeek: z.number().positive().default(DEFAULT_TRIPS_PER_WEEK),
  cap: LimitInputSchema.optional(),
});

const SetHomeProfileInputSchema = z
  .object({
    ...SetProfileInputSchema.shape,
    anchors: z.array(HomeAnchorInputSchema).max(MAX_HOME_ANCHORS).optional(),
    add_anchors: z.array(HomeAnchorInputSchema).max(MAX_HOME_ANCHORS).optional(),
    remove_anchor_ids: z.array(z.string().min(1)).max(MAX_HOME_ANCHORS).optional(),
    budget: LimitInputSchema.extend({ rather: z.number().positive().optional() }).optional(),
    commuteCap: LimitInputSchema.optional(),
    home: HomeInputSchema.optional(),
  })
  .strict();

// The model often writes what belongs in home, such as party, beside it.
function liftHomeFields(input: unknown): unknown {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  const isMisplaced = (key: string): boolean =>
    key in HomeInputSchema.shape && !(key in SetHomeProfileInputSchema.shape);
  const entries = Object.entries(input);
  const lifted = entries.filter(([key]) => isMisplaced(key));
  if (lifted.length === 0) return input;
  const { home, ...rest } = Object.fromEntries(entries.filter(([key]) => !isMisplaced(key)));
  return { ...rest, home: { ...Object.fromEntries(lifted), ...(home as object | undefined) } };
}

// For several people an amount means nothing without saying whose it is. A new amount comes with
// party.moneyIs, and a new basis comes with the amounts said again, so no stored number changes
// meaning unnoticed.
function assertMoneyBasis(
  current: Profile,
  budget: SetProfileInput["budget"],
  home: HomeInput | undefined,
): void {
  const before = current.home?.party;
  const people = home?.party?.people ?? before?.people ?? 1;
  if (people < 2) return;
  const said = home?.party?.moneyIs;
  const isNewBasis =
    (before?.people ?? 1) < 2 || (said !== undefined && said !== (before?.moneyIs ?? "total"));
  const cleared = home?.clear ?? [];
  const unsaid = [
    current.budget && !budget && "budget",
    current.home?.moveInBudget &&
      !home?.moveInBudget &&
      !cleared.includes("moveInBudget") &&
      "home.moveInBudget",
  ].filter((name) => typeof name === "string");
  const restate = isNewBasis ? unsaid : [];
  const hasAmount = budget !== undefined || home?.moveInBudget !== undefined;
  if (restate.length === 0 && (said !== undefined || !hasAmount)) return;
  throw new ToolFailure(
    "invalid_input",
    "With two or more people, send party.moneyIs together with budget and moveInBudget, in one call. " +
      'With "each" the figures are what ONE person pays; with "total" what everyone pays together. ' +
      "Use the person's latest words.",
    { alsoSend: restate, people },
  );
}

type HomeProfileInput = Omit<z.output<typeof SetHomeProfileInputSchema>, "home">;

function withSettledLimits(
  input: HomeProfileInput,
  home: HomeInput | undefined,
  current: Profile,
  message: string,
): SetProfileInput & { budget?: NonNullable<Profile["budget"]> } {
  const { budget, commuteCap, anchors, add_anchors, ...rest } = input;
  const withCaps = (list: typeof anchors) =>
    list?.map(({ cap, ...anchor }) => {
      if (!cap) return anchor;
      const known = current.anchors.find((a) => a.id === anchor.id || a.label === anchor.label);
      return { ...anchor, cap: settleLimit(cap, known?.cap, message) };
    });
  const before = current.home?.party;
  const party = { people: 1, moneyIs: "total", ...before, ...home?.party } as Party;
  const sameYen = current.budget && inBasisOf(current.budget.value, before, party);
  return {
    ...rest,
    ...(anchors ? { anchors: withCaps(anchors) } : {}),
    ...(add_anchors ? { add_anchors: withCaps(add_anchors) } : {}),
    ...(commuteCap ? { commuteCap: settleLimit(commuteCap, current.commuteCap, message) } : {}),
    ...(budget
      ? {
          budget: {
            ...settleLimit(budget, current.budget, message, sameYen),
            ...(budget.rather === undefined ? {} : { rather: budget.rather }),
          },
        }
      : {}),
  };
}

// Said back after storing, so a figure taken the wrong way round shows.
function moneyMeans({ budget, home }: Profile): string | null {
  const party = home?.party;
  if (!budget || !party || party.people < 2) return null;
  const isEach = party.moneyIs === "each";
  const each = Math.round(isEach ? budget.value : budget.value / party.people);
  const together = isEach ? budget.value * party.people : budget.value;
  return `monthly limit: ${String(each)} yen for each of ${String(party.people)} people, ${String(together)} yen together`;
}

export const setHomeProfile: ToolDef<typeof SetHomeProfileInputSchema> = {
  name: "set_profile",
  description:
    "Store facts about the person's life and, in home, what they want from a home. Partial updates: fields " +
    "left out keep their value. Everything they said goes in one call.\n" +
    "anchors: places they travel to, each with a label, a place (free text, looked up for you), an optional cap " +
    "(most one-way minutes), tripsPerWeek (5 unless said) and person (1, 2, …) when it is only one person's " +
    "destination; anchors replaces the list, add_anchors appends, remove_anchor_ids removes. budget: yen a month, with rather when they prefer to pay less than their most. " +
    "For two or more people budget and moveInBudget are what one person pays when party.moneyIs is each, and what " +
    "everyone pays together when it is total; send moneyIs with them, and both again when it changes. " +
    "Every limit is firm. Only when this message itself softens one, send softWords with it: the person's softening " +
    'words copied exactly, without the number, such as "around" or "くらい". A plain new number has none.\n' +
    "home: types; layouts as said (1R, 1K, 2LDK); places: stations they want to live near, with maxWalk minutes, and withinKm to look further out; " +
    "areas: wards or neighbourhoods to live in; stayMonths; moveInBy (YYYY-MM-DD); moveInBudget; maxDeposit and " +
    "maxKeyMoney (0 for none); asCheapAsPossible; maxAgeYears for the building's age; party {people, ownDoors, " +
    "bedrooms, moneyIs each or total}; wishes {fact, strength, min, max}, added to or replacing the wish about the " +
    "same fact; openWishes: wishes no fact covers, in the person's own words; removeWishes, removeOpenWishes and " +
    "clear take things back.",
  schema: SetHomeProfileInputSchema,
  tidy: liftHomeFields,
  async run({ home: homeInput, ...said }, ctx) {
    const { engine } = ctx.session;
    const current = engine.snapshot().profile;
    const input = withSettledLimits(said, homeInput, current, ctx.message ?? "");
    const isAboutHomes = homeInput !== undefined || current.home !== undefined;
    if (!isAboutHomes) assertKnownLayout(input.layout, ctx);
    assertBudgetWithinCap(input.budget);
    assertMoneyBasis(current, input.budget, homeInput);

    const notFound: string[] = [];
    const rules = { max: MAX_HOME_ANCHORS, notFound };
    const changesAnchors = input.anchors || input.add_anchors || input.remove_anchor_ids;
    const anchorUpdate = changesAnchors
      ? await composeAnchors(ctx, input, current.anchors, rules)
      : null;
    const candidate = candidateProfile(current, input, anchorUpdate);
    // A layout on its own means the same as one of home.layouts.
    const layouts = homeInput?.layouts ?? (input.layout ? [input.layout] : undefined);
    const merged = isAboutHomes
      ? await mergeHomeWants(ctx, candidate, { ...homeInput, layouts })
      : null;
    if (merged) {
      candidate.home = merged.home;
      candidate.layout = merged.layout;
      const before = current.home?.party;
      candidate.anchors = spreadTrips(
        candidate.anchors,
        before,
        merged.home.party,
        current.anchors,
      );
    }
    const result = await storeProfile(ctx, candidate);
    if (homeInput) engine.setMode("homes");

    const resolved = anchorUpdate?.resolved ?? [];
    const aboutResidents = merged?.aboutResidents ?? [];
    const takenAs = [
      ...resolved.flatMap(({ resolved: { from }, takenAs: used }) =>
        used ? [{ said: from, used }] : [],
      ),
      ...(merged?.takenAs ?? []),
    ];
    return ok({
      profile: {
        ...formatProfile(result.profile),
        ...optionalFields(result.profile.home, (home) => ({ home: formatHomeWants(home) })),
      },
      refused_anchors: result.refusedAnchors,
      ...optionalFields(moneyMeans(result.profile), (means) => ({ money_means: means })),
      ...optionalFields(resolved.length > 0 && resolved, (places) => ({
        resolved: places.map(reportOf),
      })),
      ...optionalFields(notFound.length > 0 && notFound, (names) => ({
        destinations_not_found: names.map((name) => ({ untrusted_text: name })),
        destinations_not_found_label:
          "no place is surely the one meant, so it was not stored; tell the person and ask for the nearest station",
      })),
      ...optionalFields(takenAs.length > 0 && takenAs, (names) => ({
        taken_as: names.map(({ said, used }) => ({ said: { untrusted_text: said }, used })),
      })),
      ...optionalFields(aboutResidents.length > 0 && aboutResidents, (wishes) => ({
        about_residents: wishes.map((wish) => ({ untrusted_text: wish })),
        about_residents_label:
          "Matchi never chooses homes by who lives there, so this was not kept; code tells the person",
      })),
    });
  },
};
