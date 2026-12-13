"use client";
import { LAYOUT_IDS, LAYOUTS, type PlaceSuggestion } from "@tokyo/shared";
import type { ProfileForm as Form } from "../lib/profile";
import type { usePlaceSearch } from "../lib/usePlaceSearch";
import { JaText } from "../../components/JaText";
import { PlaceCombobox } from "./PlaceCombobox";
import { field, linkBtn } from "./ui";

const LAYOUT_OPTIONS = [
  { id: "", label: "Not set" },
  ...LAYOUT_IDS.map((id) => ({ id: id as string, label: LAYOUTS[id].label })),
];

function AnchorField({
  anchor,
  search,
  destinationId,
  onClear,
  onChoose,
}: {
  anchor: Form["anchor"];
  search: ReturnType<typeof usePlaceSearch>;
  destinationId: string;
  onClear: () => void;
  onChoose: (place: PlaceSuggestion) => void;
}) {
  if (!anchor)
    return (
      <PlaceCombobox
        inputId={destinationId}
        query={search.query}
        onQueryChange={search.setQuery}
        results={search.results}
        searching={search.searching}
        failed={search.failed}
        onChoose={onChoose}
      />
    );
  return (
    <div className="mt-2 flex items-center justify-between gap-3 border border-moss bg-paper-soft px-3 text-sm">
      <span className="min-w-0 break-words">
        <JaText text={anchor.label} />
      </span>
      <button type="button" className={`${linkBtn} min-h-11 shrink-0`} onClick={onClear}>
        Change
      </button>
    </div>
  );
}

export function WhereFields({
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
    <fieldset className="space-y-4">
      <legend className="font-serif text-xl">Where</legend>
      <div>
        <label htmlFor={destinationId} className="text-sm">
          Where do you need to be?
        </label>
        <AnchorField
          anchor={form.anchor}
          search={search}
          destinationId={destinationId}
          onClear={() => onChange({ anchor: null })}
          onChoose={onChoose}
        />
      </div>
      <label className="block text-sm">
        Trips per week
        <input
          type="number"
          min={0.5}
          step={0.5}
          value={form.tripsPerWeek}
          onChange={(e) => onChange({ tripsPerWeek: e.target.value })}
          className={field}
        />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-moss"
          checked={form.lateReturn}
          onChange={(e) => onChange({ lateReturn: e.target.checked })}
        />
        Often home late
      </label>
    </fieldset>
  );
}

export function LimitFields({
  legend,
  label,
  value,
  firm,
  onValue,
  onFirm,
}: {
  legend: string;
  label: string;
  value: string;
  firm: boolean;
  onValue: (value: string) => void;
  onFirm: (firm: boolean) => void;
}) {
  return (
    <fieldset>
      <legend className="font-serif text-xl">{legend}</legend>
      <label className="mt-3 block text-sm">
        {label}
        <input
          type="number"
          min={1}
          step="any"
          inputMode="numeric"
          value={value}
          onChange={(e) => onValue(e.target.value)}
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
          checked={firm}
          onChange={(e) => onFirm(e.target.checked)}
        />
        This is a hard limit
      </label>
    </fieldset>
  );
}

export function LayoutFields({
  layout,
  onChange,
}: {
  layout: string;
  onChange: (layout: string) => void;
}) {
  return (
    <fieldset>
      <legend className="font-serif text-xl">Your layout</legend>
      <div className="mt-3 flex flex-wrap gap-2">
        {LAYOUT_OPTIONS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={layout === id}
            className={`min-h-11 border px-3 text-sm ${layout === id ? "border-moss bg-sage" : "border-line-strong bg-paper-soft hover:border-ink"}`}
            onClick={() => onChange(id)}
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
