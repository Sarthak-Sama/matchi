"use client";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import type { PlaceSuggestion } from "@tokyo/shared";
import { field } from "./ui";

type ArrowKey = "ArrowDown" | "ArrowUp";

function nextActive(current: number, key: ArrowKey, count: number): number {
  if (count === 0) return -1;
  if (key === "ArrowDown") return (current + 1) % count;
  return current <= 0 ? count - 1 : current - 1;
}

function PlaceOptionLabel({ place }: { place: PlaceSuggestion }) {
  return (
    <>
      {place.name}
      {place.nameJa && place.nameJa !== place.name && (
        <>
          {" ("}
          <span lang="ja">{place.nameJa}</span>
          {")"}
        </>
      )}
      <span className="ml-2 text-xs text-ink-muted">
        {place.kind === "station" ? "station" : (place.category ?? "place")}
      </span>
    </>
  );
}

function PlaceOptions({
  listId,
  results,
  active,
  searching,
  failed,
  onChoose,
}: {
  listId: string;
  results: PlaceSuggestion[];
  active: number;
  searching: boolean;
  failed: boolean;
  onChoose: (place: PlaceSuggestion) => void;
}) {
  return (
    <div className="absolute z-10 mt-1 max-h-60 w-full overflow-auto border border-line-strong bg-paper-soft">
      {searching && (
        <p role="status" className="px-3 py-2 text-xs text-ink-muted">
          Searching…
        </p>
      )}
      {failed && (
        <p role="alert" className="px-3 py-2 text-xs text-brick">
          Place search couldn’t connect. Try again.
        </p>
      )}
      <ul id={listId} role="listbox" aria-label="Places">
        {results.map((place, i) => (
          <li
            key={`${place.kind}-${place.id}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={active === i}
            className={active === i ? "bg-sage" : ""}
          >
            <button
              type="button"
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onChoose(place)}
              className="block min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-sage"
            >
              <PlaceOptionLabel place={place} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlaceCombobox({
  inputId,
  query,
  onQueryChange,
  results,
  searching,
  failed,
  onChoose,
}: {
  inputId: string;
  query: string;
  onQueryChange: (query: string) => void;
  results: PlaceSuggestion[];
  searching: boolean;
  failed: boolean;
  onChoose: (place: PlaceSuggestion) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => setActive(-1), [query]);

  function choose(place: PlaceSuggestion) {
    setOpen(false);
    onChoose(place);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const key: ArrowKey = e.key;
      e.preventDefault();
      setOpen(true);
      setActive((i) => nextActive(i, key, results.length));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (results[active]) choose(results[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        id={inputId}
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        placeholder="A station or place"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        className={field}
        onKeyDown={onKeyDown}
      />
      {open && (results.length > 0 || searching || failed) && (
        <PlaceOptions
          listId={listId}
          results={results}
          active={active}
          searching={searching}
          failed={failed}
          onChoose={choose}
        />
      )}
    </div>
  );
}
