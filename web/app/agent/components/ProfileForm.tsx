"use client";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { PlaceSuggestion } from "@tokyo/shared";
import {
  EMPTY_FORM,
  buildProfile,
  formFromProfile,
  type ProfileForm as Form,
} from "../lib/profile";
import type { Profile, ProfileResult } from "../lib/types";
import type { SaveProfile } from "../lib/useEvidenceActions";
import { usePlaceSearch } from "../lib/usePlaceSearch";
import { LayoutFields, LimitFields, WhereFields } from "./ProfileFields";
import { btnPrimary, linkBtn } from "./ui";

const REFUSAL_WHY: Record<ProfileResult["refusedAnchors"][number]["reason"], string> = {
  outside_coverage:
    "It is too far from Tokyo for our train data, or no area can reach it by rail or on foot.",
  no_station_within_1500m: "There is no station within 1.5 km of it in our data.",
  unknown_station: "We don’t know that station.",
  no_times: "We couldn’t work out travel times to it.",
};
const REFUSAL_ACTION = "Try the nearest station, up to about 40 km from Tokyo Station.";

const MISSING_LABELS: Record<string, string> = {
  anchor: "where you need to be",
  trips_per_week: "trips per week",
};

function ProfileResultNotes({
  result,
  submittedLabel,
}: {
  result: ProfileResult;
  submittedLabel: string;
}) {
  return (
    <>
      <p>{result.feasibleCount} areas fit your limits.</p>
      {result.refusedAnchors.map((r) => (
        <p key={r.anchorId} role="alert" className="text-brick">
          <strong className="font-medium">{submittedLabel || "That place"}</strong> wasn’t added.{" "}
          {REFUSAL_WHY[r.reason] ?? r.message} {REFUSAL_ACTION}
        </p>
      ))}
      {!!result.missing.length && (
        <p className="text-ink-muted">
          Still needed: {result.missing.map((m) => MISSING_LABELS[m] ?? m).join(", ")}.
        </p>
      )}
    </>
  );
}

function anchorFromPlace(place: PlaceSuggestion): Form["anchor"] {
  const label =
    place.nameJa && place.nameJa !== place.name ? `${place.name} (${place.nameJa})` : place.name;
  return place.kind === "station"
    ? { label, stationId: place.id }
    : { label, point: { lat: place.lat, lon: place.lon } };
}

function useHydratedForm(profile: Profile | undefined, clearSearch: () => void) {
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const dirty = useRef(false);

  function update(patch: Partial<Form>) {
    dirty.current = true;
    setForm((f) => ({ ...f, ...patch }));
  }

  function clear() {
    dirty.current = true;
    setForm(EMPTY_FORM);
    clearSearch();
  }

  useEffect(() => {
    if (profile && !dirty.current) {
      setForm(formFromProfile(profile));
      clearSearch();
    }
  }, [profile, clearSearch]);

  return { form, dirty, update, clear };
}

function ProfileFields({
  form,
  search,
  destinationId,
  onChange,
  onChoose,
}: {
  form: Form;
  search: ReturnType<typeof usePlaceSearch>;
  destinationId: string;
  onChange: (patch: Partial<Form>) => void;
  onChoose: (place: PlaceSuggestion) => void;
}) {
  return (
    <>
      <WhereFields
        form={form}
        search={search}
        destinationId={destinationId}
        onChange={onChange}
        onChoose={onChoose}
      />
      <LimitFields
        legend="Money"
        label="Monthly budget (yen)"
        value={form.budget}
        firm={form.budgetFirm}
        onValue={(budget) => onChange({ budget })}
        onFirm={(budgetFirm) => onChange({ budgetFirm })}
      />
      <LimitFields
        legend="Time"
        label="Commute cap (minutes, one way)"
        value={form.commuteCap}
        firm={form.commuteCapFirm}
        onValue={(commuteCap) => onChange({ commuteCap })}
        onFirm={(commuteCapFirm) => onChange({ commuteCapFirm })}
      />
      <LayoutFields layout={form.layout} onChange={(layout) => onChange({ layout })} />
    </>
  );
}

function FormActions({ disabled, onClear }: { disabled: boolean; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <button type="submit" disabled={disabled} className={btnPrimary}>
        Update my shortlist
      </button>
      <button type="button" className={`${linkBtn} min-h-11`} onClick={onClear}>
        Clear
      </button>
    </div>
  );
}

export function ProfileForm({
  profile,
  profileResult,
  disabled,
  onSave,
  onSaved,
}: {
  profile: Profile | undefined;
  profileResult: ProfileResult | null;
  disabled: boolean;
  onSave: SaveProfile;
  onSaved: (result: ProfileResult) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const search = usePlaceSearch();
  const { setQuery } = search;
  const clearSearch = useCallback(() => setQuery(""), [setQuery]);
  const { form, dirty, update, clear } = useHydratedForm(profile, clearSearch);
  const submittedLabel = useRef("");
  const destinationId = `${useId()}-destination`;

  function choose(place: PlaceSuggestion) {
    update({ anchor: anchorFromPlace(place) });
    clearSearch();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const built = buildProfile(form, profile);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(null);
    submittedLabel.current = form.anchor?.label ?? "";
    // This form edits the primary trip. Keep other stops added through chat.
    if (profile?.anchors.length && built.profile.anchors[0]) {
      const primary = profile.anchors[0]!;
      built.profile.anchors[0].id = primary.id;
      built.profile.anchors[0].period = primary.period;
      if (primary.cap) built.profile.anchors[0].cap = primary.cap;
      built.profile.anchors.push(...profile.anchors.slice(1));
    }
    const saved = await onSave(built.profile);
    if (saved && !saved.result.refusedAnchors.length && !saved.result.missing.length) {
      dirty.current = false;
      onSaved(saved.result);
    }
  }

  return (
    <section aria-label="Your details form">
      <form onSubmit={submit} className="space-y-6">
        <ProfileFields
          form={form}
          search={search}
          destinationId={destinationId}
          onChange={update}
          onChoose={choose}
        />
        {error && (
          <p role="alert" className="text-sm text-brick">
            {error}
          </p>
        )}
        <FormActions
          disabled={disabled}
          onClear={() => {
            clear();
            setError(null);
          }}
        />
      </form>
      <div data-testid="profile-result" aria-live="polite" className="mt-4 space-y-2 text-sm">
        {profileResult && (
          <ProfileResultNotes result={profileResult} submittedLabel={submittedLabel.current} />
        )}
      </div>
    </section>
  );
}
