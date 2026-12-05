"use client";
import { JaText } from "./JaText";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LAYOUT_IDS, LAYOUTS, type PlaceSuggestion } from "@tokyo/shared";
import {
  EMPTY_FORM,
  buildProfile,
  formFromProfile,
  type ProfileForm as Form,
} from "../lib/profile";
import type { Profile, ProfileResult } from "../lib/types";
import type { AgentController } from "../lib/useAgent";
import { usePlaceSearch } from "../lib/usePlaceSearch";
import { PlaceCombobox } from "./PlaceCombobox";
import { btnPrimary, field, linkBtn } from "./ui";

const MISSING_LABELS: Record<string, string> = {
  anchor: "where you need to be",
  trips_per_week: "trips per week",
};

const LAYOUT_OPTIONS = [
  { id: "", label: "Not set" },
  ...LAYOUT_IDS.map((id) => ({ id: id as string, label: LAYOUTS[id].label })),
];

function ProfileResultNotes({ result }: { result: ProfileResult }) {
  return (
    <>
      <p>{result.feasibleCount} areas fit your limits.</p>
      {result.refusedAnchors.map((r) => (
        <p key={r.anchorId} className="text-brick">
          Place not accepted: {r.message}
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
  onSave: AgentController["saveProfile"];
  onSaved: (result: ProfileResult) => void;
}) {
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const search = usePlaceSearch();
  const dirty = useRef(false);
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
    const saved = await onSave(built.profile);
    if (saved && !saved.result.refusedAnchors.length && !saved.result.missing.length) {
      dirty.current = false;
      onSaved(saved.result);
    }
  }

  return (
    <section aria-label="Your details form">
      <form onSubmit={submit} className="space-y-6">
        <fieldset className="space-y-4">
          <legend className="font-serif text-xl">Where</legend>
          <div>
            <label htmlFor={destinationId} className="text-sm">
              Where do you need to be?
            </label>
            {form.anchor ? (
              <div className="mt-2 flex items-center justify-between gap-3 border border-moss bg-paper-soft px-3 text-sm">
                <span className="min-w-0 break-words">
                  <JaText text={form.anchor.label} />
                </span>
                <button
                  type="button"
                  className={`${linkBtn} min-h-11 shrink-0`}
                  onClick={() => update({ anchor: null })}
                >
                  Change
                </button>
              </div>
            ) : (
              <PlaceCombobox
                inputId={destinationId}
                query={search.query}
                onQueryChange={search.setQuery}
                results={search.results}
                searching={search.searching}
                failed={search.failed}
                onChoose={choose}
              />
            )}
          </div>
          <label className="block text-sm">
            Trips per week
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={form.tripsPerWeek}
              onChange={(e) => update({ tripsPerWeek: e.target.value })}
              className={field}
            />
          </label>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-moss"
              checked={form.lateReturn}
              onChange={(e) => update({ lateReturn: e.target.checked })}
            />
            Often home late
          </label>
        </fieldset>
        <fieldset>
          <legend className="font-serif text-xl">Money</legend>
          <label className="mt-3 block text-sm">
            Monthly budget (yen)
            <input
              type="number"
              min={1}
              step="any"
              inputMode="numeric"
              value={form.budget}
              onChange={(e) => update({ budget: e.target.value })}
              className={field}
            />
          </label>
          <label
            className="flex min-h-11 items-center gap-3 text-sm"
            title="Areas over this are left out entirely."
          >
            <input
              type="checkbox"
              className="size-4 accent-moss"
              checked={form.budgetFirm}
              onChange={(e) => update({ budgetFirm: e.target.checked })}
            />
            This is a hard limit
          </label>
        </fieldset>
        <fieldset>
          <legend className="font-serif text-xl">Time</legend>
          <label className="mt-3 block text-sm">
            Commute cap (minutes, one way)
            <input
              type="number"
              min={1}
              step="any"
              inputMode="numeric"
              value={form.commuteCap}
              onChange={(e) => update({ commuteCap: e.target.value })}
              className={field}
            />
          </label>
          <label
            className="flex min-h-11 items-center gap-3 text-sm"
            title="Areas over this are left out entirely."
          >
            <input
              type="checkbox"
              className="size-4 accent-moss"
              checked={form.commuteCapFirm}
              onChange={(e) => update({ commuteCapFirm: e.target.checked })}
            />
            This is a hard limit
          </label>
        </fieldset>
        <fieldset>
          <legend className="font-serif text-xl">Your layout</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {LAYOUT_OPTIONS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={form.layout === id}
                className={`min-h-11 border px-3 text-sm ${form.layout === id ? "border-moss bg-sage" : "border-line-strong bg-paper-soft hover:border-ink"}`}
                onClick={() => update({ layout: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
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
        {profileResult && <ProfileResultNotes result={profileResult} />}
      </div>
    </section>
  );
}
