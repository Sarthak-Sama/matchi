"use client";

import type { FocusEvent, KeyboardEvent, RefObject } from "react";
import { useId, useRef } from "react";

import type { PlaceSuggestion, StationSuggestion } from "@tokyo/shared";

import { useComboboxNavigation } from "../../lib/useComboboxNavigation";
import { CloseIcon, DestinationMark } from "./icons";

interface DestinationFieldProps {
  readonly query: string;
  readonly selectedLabel: string | null;
  readonly selectedKind: "station" | "point" | null;
  readonly placeSuggestions: readonly PlaceSuggestion[];
  readonly placesLoading: boolean;
  readonly stationFallback: readonly StationSuggestion[];
  readonly stationFallbackLoading: boolean;
  readonly showStationFallback: boolean;
  readonly autocompleteFailed: boolean;
  readonly onEditQuery: (value: string) => void;
  readonly onClear: () => void;
  readonly onSelectPlace: (place: PlaceSuggestion) => void;
  readonly onSelectStation: (station: StationSuggestion) => void;
  readonly onRetry: () => void;
}

interface SuggestionOption {
  readonly key: string;
  readonly primary: string;
  readonly secondary: string | null;
  readonly lines: string | null;
  readonly badge: string;
  readonly select: () => void;
}

function japaneseAlias(primary: string, nameJa: string | null): string | null {
  return nameJa && nameJa !== primary ? nameJa : null;
}

function placeBadge(place: PlaceSuggestion): string {
  if (place.kind === "station") return "Station";
  return place.category ?? "Place";
}

function placeOption(
  place: PlaceSuggestion,
  onSelect: (place: PlaceSuggestion) => void,
): SuggestionOption {
  return {
    key: place.id,
    primary: place.name,
    secondary: japaneseAlias(place.name, place.nameJa),
    lines: null,
    badge: placeBadge(place),
    select: () => onSelect(place),
  };
}

function stationOption(
  station: StationSuggestion,
  onSelect: (station: StationSuggestion) => void,
): SuggestionOption {
  return {
    key: station.stationGroupId,
    primary: station.nameEn,
    secondary: japaneseAlias(station.nameEn, station.nameJa),
    lines: station.lines.length > 0 ? station.lines.join(" · ") : null,
    badge: "Station",
    select: () => onSelect(station),
  };
}

function buildOptions(props: DestinationFieldProps): SuggestionOption[] {
  if (props.showStationFallback) {
    return props.stationFallback.map((station) => stationOption(station, props.onSelectStation));
  }
  return props.placeSuggestions.map((place) => placeOption(place, props.onSelectPlace));
}

function optionDomId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`;
}

function hasDropdownContent(props: DestinationFieldProps, optionCount: number): boolean {
  const hasSomethingToSay =
    optionCount > 0 ||
    props.placesLoading ||
    props.stationFallbackLoading ||
    props.autocompleteFailed ||
    props.showStationFallback;
  return props.query.trim().length > 0 && hasSomethingToSay;
}

function announcement(placesLoading: boolean, showDropdown: boolean, optionCount: number): string {
  if (placesLoading) return "Searching destinations…";
  if (showDropdown && optionCount > 0) {
    return `${optionCount} suggestions available. Use arrow keys to move, Enter to choose.`;
  }
  return "";
}

function useDestinationCombobox(props: DestinationFieldProps) {
  const listboxId = useId();
  const inputId = "destination-query";
  const statusId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasSelection = props.selectedLabel !== null;
  const options = buildOptions(props);
  const combobox = useComboboxNavigation({
    options,
    optionId: (index) => optionDomId(listboxId, index),
    onChoose: choose,
  });
  const { isOpen, activeIndex } = combobox;

  const showDropdown = isOpen && !hasSelection && hasDropdownContent(props, options.length);
  const activeDescendantId = activeIndex >= 0 ? optionDomId(listboxId, activeIndex) : undefined;

  function choose(option: SuggestionOption): void {
    option.select();
    combobox.close();
    inputRef.current?.focus();
  }

  function changeSelection(): void {
    props.onClear();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function editQuery(value: string): void {
    props.onEditQuery(value);
    combobox.setIsOpen(true);
    combobox.setActiveIndex(-1);
  }

  function closeWhenFocusLeaves(event: FocusEvent<HTMLInputElement>): void {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) combobox.close();
  }

  return {
    listboxId,
    inputId,
    statusId,
    rootRef,
    inputRef,
    options,
    activeIndex,
    activeDescendantId,
    showDropdown,
    setActiveIndex: combobox.setActiveIndex,
    openDropdown: () => combobox.setIsOpen(true),
    handleKeyDown: combobox.handleKeyDown,
    choose,
    changeSelection,
    editQuery,
    closeWhenFocusLeaves,
  };
}

export function DestinationField(props: DestinationFieldProps) {
  const field = useDestinationCombobox(props);
  const hasSelection = props.selectedLabel !== null;

  return (
    <div ref={field.rootRef} className="relative">
      <label htmlFor={field.inputId} className="label-utility text-ink">
        Where do you need to be?
      </label>

      {hasSelection ? (
        <SelectedDestinationCard
          label={props.selectedLabel}
          kind={props.selectedKind}
          onChange={field.changeSelection}
        />
      ) : (
        <QueryInput
          inputRef={field.inputRef}
          inputId={field.inputId}
          listboxId={field.listboxId}
          statusId={field.statusId}
          query={props.query}
          loading={props.placesLoading}
          expanded={field.showDropdown}
          activeDescendantId={field.activeDescendantId}
          onChange={field.editQuery}
          onFocus={field.openDropdown}
          onBlur={field.closeWhenFocusLeaves}
          onKeyDown={field.handleKeyDown}
        />
      )}

      <span id={field.statusId} role="status" aria-live="polite" className="sr-only">
        {announcement(props.placesLoading, field.showDropdown, field.options.length)}
      </span>

      {field.showDropdown && (
        <SuggestionDropdown
          options={field.options}
          listboxId={field.listboxId}
          activeIndex={field.activeIndex}
          query={props.query}
          showStationFallback={props.showStationFallback}
          stationFallbackLoading={props.stationFallbackLoading}
          autocompleteFailed={props.autocompleteFailed}
          onActivate={field.setActiveIndex}
          onChoose={field.choose}
          onRetry={props.onRetry}
        />
      )}

      {hasSelection && (
        <span role="status" className="sr-only">
          Destination selected: {props.selectedLabel}
        </span>
      )}
    </div>
  );
}

function QueryInput({
  inputRef,
  inputId,
  listboxId,
  statusId,
  query,
  loading,
  expanded,
  activeDescendantId,
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
}: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly inputId: string;
  readonly listboxId: string;
  readonly statusId: string;
  readonly query: string;
  readonly loading: boolean;
  readonly expanded: boolean;
  readonly activeDescendantId: string | undefined;
  readonly onChange: (value: string) => void;
  readonly onFocus: () => void;
  readonly onBlur: (event: FocusEvent<HTMLInputElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="relative mt-2">
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listboxId}
        aria-activedescendant={activeDescendantId}
        aria-autocomplete="list"
        aria-describedby={statusId}
        autoComplete="off"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        placeholder="Station, office or campus"
        className="field-control min-h-12 w-full px-4 py-3 text-base placeholder:text-stone"
      />
      {loading && (
        <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-[11px] text-ink-muted">
          Searching…
        </span>
      )}
    </div>
  );
}

function SelectedDestinationCard({
  label,
  kind,
  onChange,
}: {
  readonly label: string;
  readonly kind: "station" | "point" | null;
  readonly onChange: () => void;
}) {
  return (
    <div className="mt-2 flex min-h-12 items-center gap-3 rounded-xl border border-moss bg-paper-soft px-4 py-2.5">
      <span className="text-vermilion">
        <DestinationMark />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{label}</span>
        <span className="label-utility mt-0.5 block text-[10px] text-ink-muted">
          {kind === "point" ? "Place" : "Station"} — selected
        </span>
      </span>
      <button
        type="button"
        onClick={onChange}
        className="label-utility flex min-h-11 shrink-0 items-center gap-1.5 px-2 text-ink-muted transition-colors hover:text-ink"
      >
        <CloseIcon className="size-3.5" /> Change
      </button>
    </div>
  );
}

function SuggestionDropdown({
  options,
  listboxId,
  activeIndex,
  query,
  showStationFallback,
  stationFallbackLoading,
  autocompleteFailed,
  onActivate,
  onChoose,
  onRetry,
}: {
  readonly options: readonly SuggestionOption[];
  readonly listboxId: string;
  readonly activeIndex: number;
  readonly query: string;
  readonly showStationFallback: boolean;
  readonly stationFallbackLoading: boolean;
  readonly autocompleteFailed: boolean;
  readonly onActivate: (index: number) => void;
  readonly onChoose: (option: SuggestionOption) => void;
  readonly onRetry: () => void;
}) {
  const noOptions = options.length === 0;

  return (
    <div className="absolute inset-x-0 top-full z-30 mt-2 origin-top overflow-hidden rounded-xl motion-safe:animate-[arrive_.18s_var(--ease-rail)] border border-line-strong bg-paper-soft shadow-[0_16px_40px_rgba(40,36,31,0.12)]">
      {!noOptions && (
        <ul
          role="listbox"
          id={listboxId}
          aria-label="Destination suggestions"
          className="max-h-72 overflow-y-auto"
        >
          {showStationFallback && (
            <li
              aria-hidden="true"
              className="border-b border-line bg-warning/60 px-4 py-2 text-[11px] text-ink-muted"
            >
              No place match for &ldquo;{query.trim()}&rdquo; — choose a station directly:
            </li>
          )}
          {options.map((option, index) => (
            <SuggestionItem
              key={option.key}
              option={option}
              id={optionDomId(listboxId, index)}
              isActive={index === activeIndex}
              onActivate={() => onActivate(index)}
              onChoose={() => onChoose(option)}
            />
          ))}
        </ul>
      )}

      {noOptions && (
        <EmptyDropdownMessage
          query={query}
          showStationFallback={showStationFallback}
          stationFallbackLoading={stationFallbackLoading}
          autocompleteFailed={autocompleteFailed}
        />
      )}

      {autocompleteFailed && <RetryNotice onRetry={onRetry} />}
    </div>
  );
}

function EmptyDropdownMessage({
  query,
  showStationFallback,
  stationFallbackLoading,
  autocompleteFailed,
}: {
  readonly query: string;
  readonly showStationFallback: boolean;
  readonly stationFallbackLoading: boolean;
  readonly autocompleteFailed: boolean;
}) {
  if (stationFallbackLoading) {
    return <p className="px-4 py-3 text-[13px] text-ink-muted">Searching stations…</p>;
  }
  if (showStationFallback && !autocompleteFailed) {
    return (
      <p className="px-4 py-3 text-[13px] text-ink-muted">
        No destination or station matches &ldquo;{query.trim()}&rdquo;. Check the spelling, or try a
        nearby landmark.
      </p>
    );
  }
  return null;
}

function RetryNotice({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <p className="text-[13px] text-brick">Suggestions could not be loaded. Your text is kept.</p>
      <button
        type="button"
        onClick={onRetry}
        className="label-utility min-h-11 shrink-0 border border-line-strong px-3 text-ink transition-colors hover:border-ink"
      >
        Try again
      </button>
    </div>
  );
}

function SuggestionItem({
  option,
  id,
  isActive,
  onActivate,
  onChoose,
}: {
  readonly option: SuggestionOption;
  readonly id: string;
  readonly isActive: boolean;
  readonly onActivate: () => void;
  readonly onChoose: () => void;
}) {
  return (
    <li role="presentation">
      <button
        type="button"
        id={id}
        role="option"
        aria-selected={isActive}
        onMouseEnter={onActivate}
        onClick={onChoose}
        className={`flex min-h-11 w-full items-baseline gap-3 px-4 py-2.5 text-left ${
          isActive ? "bg-sage" : ""
        }`}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">
            {option.primary}
            {option.secondary && (
              <span lang="ja" className="ml-2 font-normal text-ink-muted">
                {option.secondary}
              </span>
            )}
          </span>
          {option.lines && (
            <span className="mt-0.5 block truncate text-[11px] text-ink-muted">{option.lines}</span>
          )}
        </span>
        <span className="label-utility shrink-0 text-[9px] text-ink-muted">{option.badge}</span>
      </button>
    </li>
  );
}
