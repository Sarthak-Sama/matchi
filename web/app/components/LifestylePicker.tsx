"use client";

import { AnimatePresence, motion } from "motion/react";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";
import type { Importance, LifestyleAxisId } from "@tokyo/shared";
import {
  IMPORTANCE_OPTIONS,
  LIFESTYLE_AXES,
  LIFESTYLE_AXIS_IDS,
  MAX_SELECTED_LIFESTYLE_AXES,
} from "@tokyo/shared";

import type { Preferences } from "../../lib/useSearchSettings";
import { CheckIcon } from "./icons";
import { SegmentedControl } from "./SegmentedControl";

const DEFAULT_IMPORTANCE: Importance = "medium";

const IMPORTANCE_LABELS: Record<Importance, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  essential: "Essential",
};

interface LifestylePickerProps {
  readonly preferences: Preferences;
  readonly onChange: (next: Preferences) => void;
}

export function LifestylePicker({ preferences, onChange }: LifestylePickerProps) {
  const selectedIds = LIFESTYLE_AXIS_IDS.filter((id) => preferences[id] !== undefined);
  const selectedCount = selectedIds.length;

  function toggleAxis(id: LifestyleAxisId): void {
    const isSelected = preferences[id] !== undefined;
    if (!isSelected && selectedCount >= MAX_SELECTED_LIFESTYLE_AXES) return;
    onChange({ ...preferences, [id]: isSelected ? undefined : DEFAULT_IMPORTANCE });
  }

  function rateAxis(id: LifestyleAxisId, value: Importance): void {
    onChange({ ...preferences, [id]: value });
  }

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] text-ink-muted">
          Choose {MAX_SELECTED_LIFESTYLE_AXES > 1 ? `up to ${MAX_SELECTED_LIFESTYLE_AXES}` : "one"}{" "}
          things everyday life depends on, then weigh each one.
        </p>
        <p className="label-utility text-[10px] text-ink-muted" aria-live="polite">
          {selectedCount} of {MAX_SELECTED_LIFESTYLE_AXES} selected
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Lifestyle priorities">
        {LIFESTYLE_AXIS_IDS.map((id) => {
          const isSelected = preferences[id] !== undefined;
          const disabled = !isSelected && selectedCount >= MAX_SELECTED_LIFESTYLE_AXES;
          return (
            <AxisToggleButton
              key={id}
              id={id}
              isSelected={isSelected}
              disabled={disabled}
              onToggle={() => toggleAxis(id)}
            />
          );
        })}
      </div>

      <ImportanceRatings preferences={preferences} selectedIds={selectedIds} onRate={rateAxis} />
    </div>
  );
}

function AxisToggleButton({
  id,
  isSelected,
  disabled,
  onToggle,
}: {
  readonly id: LifestyleAxisId;
  readonly isSelected: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <motion.button
      layout={!reducedMotion}
      type="button"
      aria-pressed={isSelected}
      disabled={disabled}
      onClick={onToggle}
      whileTap={reducedMotion || disabled ? undefined : { scale: 0.96 }}
      className={`flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors ${
        isSelected
          ? "border-moss bg-moss text-paper"
          : "border-line-strong text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
      }`}
    >
      {isSelected && <CheckIcon className="size-3.5 motion-safe:animate-[arrive_.2s_var(--ease-rail)]" />}
      {LIFESTYLE_AXES[id].label}
    </motion.button>
  );
}

function ImportanceRatings({
  preferences,
  selectedIds,
  onRate,
}: {
  readonly preferences: Preferences;
  readonly selectedIds: readonly LifestyleAxisId[];
  readonly onRate: (id: LifestyleAxisId, value: Importance) => void;
}) {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {selectedIds.length > 0 && (
        <motion.div
          className="mt-4 divide-y divide-line overflow-hidden border-y border-line"
          initial={reducedMotion ? false : { height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.26, ease: [0.22, 0.61, 0.36, 1] }}
        >
          {selectedIds.map((id) => (
            <div
              key={id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-[14px] font-medium">{LIFESTYLE_AXES[id].label}</span>
              <SegmentedControl<Importance>
                legend={`${LIFESTYLE_AXES[id].label} importance`}
                value={preferences[id] ?? DEFAULT_IMPORTANCE}
                options={IMPORTANCE_OPTIONS.map((option) => ({
                  value: option,
                  label: IMPORTANCE_LABELS[option],
                }))}
                onChange={(value) => onRate(id, value)}
              />
            </div>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
