"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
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

/** Why an anchor was refused, in plain words; the server message names coordinates and ids. Coverage is the 23 wards. */
const REFUSAL_WHY: Record<ProfileResult["refusedAnchors"][number]["reason"], string> = {
  outside_coverage:
    "It is outside Tokyo’s 23 wards, the area we cover, or no area can reach it by rail or on foot.",
  no_station_within_1500m: "There is no station within 1.5 km of it in our data.",
  unknown_station: "We don’t know that station.",
  no_times: "We couldn’t work out travel times to it.",
};
const REFUSAL_ACTION = "Try a station or address inside Tokyo’s 23 wards.";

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
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const search = usePlaceSearch();
  const dirty = useRef(false);
  // The refusal names an anchor id, not the place; the label last sent is what the person typed.
  const submittedLabel = useRef("");
  const destinationId = `${useId()}-destination`;

  function update(patch: Partial<Form>) {
    dirty.current = true;
    setForm((f) => ({ ...f, ...patch }));
  }

  // Hydrate from the server while clean. Closing the sheet keeps both edits and search state mounted.
  const { setQuery } = search;
  useEffect(() => {
    if (profile && !dirty.current) {
      setForm(formFromProfile(profile));
      setQuery("");
    }
  }, [profile, setQuery]);

  function choose(place: PlaceSuggestion) {
    const label =
      place.nameJa && place.nameJa !== place.name ? `${place.name} (${place.nameJa})` : place.name;
    update({
      anchor:
        place.kind === "station"
          ? { label, stationId: place.id }
          : { label, point: { lat: place.lat, lon: place.lon } },
    });
    setQuery("");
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
    const saved = await onSave(built.profile);
    if (saved && !saved.result.refusedAnchors.length && !saved.result.missing.length) {
      dirty.current = false;
      onSaved(saved.result);
    }
  }

  return (
    <section aria-label="Your details form">
      <form onSubmit={submit} className="space-y-6">
        <WhereFields
          form={form}
          search={search}
          destinationId={destinationId}
          onChange={update}
          onChoose={choose}
        />
        <LimitFields
          legend="Money"
          label="Monthly budget (yen)"
          value={form.budget}
          firm={form.budgetFirm}
          onValue={(budget) => update({ budget })}
          onFirm={(budgetFirm) => update({ budgetFirm })}
        />
        <LimitFields
          legend="Time"
          label="Commute cap (minutes, one way)"
          value={form.commuteCap}
          firm={form.commuteCapFirm}
          onValue={(commuteCap) => update({ commuteCap })}
          onFirm={(commuteCapFirm) => update({ commuteCapFirm })}
        />
        <LayoutFields layout={form.layout} onChange={(layout) => update({ layout })} />
        {error && (
          <p role="alert" className="text-sm text-brick">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={disabled} className={btnPrimary}>
            Update my shortlist
          </button>
          <button
            type="button"
            className={`${linkBtn} min-h-11`}
            onClick={() => {
              dirty.current = true;
              setForm(EMPTY_FORM);
              setQuery("");
              setError(null);
            }}
          >
            Clear
          </button>
        </div>
      </form>
      <div data-testid="profile-result" aria-live="polite" className="mt-4 space-y-2 text-sm">
        {profileResult && (
          <ProfileResultNotes result={profileResult} submittedLabel={submittedLabel.current} />
        )}
      </div>
    </section>
  );
}
