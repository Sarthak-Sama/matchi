import type { Anchor, Profile, RelaxOption } from "./types";

export interface ProfileForm {
  anchor: { label: string; stationId?: string; point?: { lat: number; lon: number } } | null;
  tripsPerWeek: string;
  lateReturn: boolean;
  budget: string;
  budgetFirm: boolean;
  commuteCap: string;
  commuteCapFirm: boolean;
  layout: string;
}

export const EMPTY_FORM: ProfileForm = {
  anchor: null,
  tripsPerWeek: "5",
  lateReturn: false,
  budget: "",
  budgetFirm: true,
  commuteCap: "",
  commuteCapFirm: true,
  layout: "",
};

function positive(text: string): number | null {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
}

type FormAnchor = NonNullable<ProfileForm["anchor"]>;

type AnchorLocation = Pick<FormAnchor, "stationId" | "point">;

function locationOf({ stationId, point }: AnchorLocation): AnchorLocation {
  const location: AnchorLocation = {};
  if (stationId) location.stationId = stationId;
  if (point) location.point = point;
  return location;
}

function buildAnchor(anchor: FormAnchor, tripsPerWeek: number, lateReturn: boolean): Anchor {
  const built: Anchor = {
    id: "main",
    label: anchor.label,
    ...locationOf(anchor),
    tripsPerWeek,
    period: "peak",
  };
  if (lateReturn) built.lateReturn = true;
  return built;
}

export function buildProfile(
  form: ProfileForm,
  base?: Pick<Profile, "enoughMultipliers" | "budget">,
): { ok: true; profile: Profile } | { ok: false; error: string } {
  const trips = positive(form.tripsPerWeek);
  if (form.anchor && trips === null)
    return { ok: false, error: "Trips per week must be a positive number." };
  if (form.budget.trim() !== "" && positive(form.budget) === null)
    return { ok: false, error: "Budget must be a positive number of yen." };
  if (form.commuteCap.trim() !== "" && positive(form.commuteCap) === null)
    return { ok: false, error: "Commute cap must be a positive number of minutes." };

  const budget = positive(form.budget);
  const cap = positive(form.commuteCap);
  const limits: Pick<Profile, "layout" | "budget" | "commuteCap"> = {};
  if (form.layout) limits.layout = form.layout;
  if (budget !== null) {
    limits.budget = { value: budget, firm: form.budgetFirm };
    const rather = base?.budget?.rather;
    if (rather !== undefined && rather < budget) limits.budget.rather = rather;
  }
  if (cap !== null) limits.commuteCap = { value: cap, firm: form.commuteCapFirm };
  const profile: Profile = {
    anchors:
      form.anchor && trips !== null ? [buildAnchor(form.anchor, trips, form.lateReturn)] : [],
    ...limits,
    enoughMultipliers: base?.enoughMultipliers ?? {},
  };
  return { ok: true, profile };
}

export function formFromProfile(profile: Profile): ProfileForm {
  const anchor = profile.anchors[0];
  return {
    anchor: anchor ? { label: anchor.label, ...locationOf(anchor) } : null,
    tripsPerWeek: anchor ? String(anchor.tripsPerWeek) : EMPTY_FORM.tripsPerWeek,
    lateReturn: anchor?.lateReturn ?? false,
    budget: profile.budget ? String(profile.budget.value) : "",
    budgetFirm: profile.budget?.firm ?? true,
    commuteCap: profile.commuteCap ? String(profile.commuteCap.value) : "",
    commuteCapFirm: profile.commuteCap?.firm ?? true,
    layout: profile.layout ?? "",
  };
}

export function applyRelax(profile: Profile, option: RelaxOption): Profile {
  const limit = option.limit === "budget" ? "budget" : "commuteCap";
  return { ...profile, [limit]: { value: option.newValue, firm: profile[limit]?.firm ?? true } };
}
