import { minutesRangeLabel, rentRangeLabel } from "../lib/derive";
import { percent } from "../lib/format";
import type { AreaSafety, ShortlistItem } from "../lib/types";

function OneWayCommute({ item }: { item: ShortlistItem }) {
  if (item.commuteMinutes === null) {
    return (
      <>
        — <span className="text-xs font-normal text-ink-muted">Ranked without a commute yet</span>
      </>
    );
  }
  return item.commuteRange
    ? minutesRangeLabel(item.commuteRange)
    : `${Math.round(item.commuteMinutes)} min`;
}

export function AreaFacts({ item }: { item: ShortlistItem }) {
  return (
    <dl className="tnum mt-3 flex flex-wrap gap-x-6 gap-y-2">
      <div>
        <dt className="sr-only">Estimated monthly rent</dt>
        <dd className="text-lg font-medium">
          {rentRangeLabel(item.rentRange)}{" "}
          <span className="text-xs font-normal text-ink-muted">/mo</span>
          <span className="block text-[11px] font-normal text-ink-muted">
            Modelled, not a listing
          </span>
        </dd>
      </div>
      <div>
        <dt className="sr-only">One-way commute</dt>
        <dd className="text-lg font-medium">
          <OneWayCommute item={item} />
        </dd>
      </div>
    </dl>
  );
}
export function SafetyChips({ safety }: { safety: AreaSafety | null }) {
  if (!safety) return null;
  const chips = [
    safety.quakeRank !== null && {
      label: `Quake ${safety.quakeRank}/5`,
      hint: "Earthquake risk rank, 1 (safest) to 5",
    },
    safety.floodShare !== null && {
      label: `Flood ${percent(safety.floodShare)}`,
      hint: "Share of the area in deep flood zones",
    },
    safety.crimeBand !== null && {
      label: `Crime ${safety.crimeBand}`,
      hint: "Reported crime compared with other areas",
    },
  ].filter((chip) => chip !== false);
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Safety">
      {chips.map((chip) => (
        <li
          key={chip.label}
          title={chip.hint}
          className="border border-line px-1.5 py-0.5 text-[11px] text-ink-muted"
        >
          {chip.label}
        </li>
      ))}
    </ul>
  );
}

export function CompareToggle({
  selected,
  disabled,
  onToggle,
}: {
  selected: boolean;
  disabled: boolean;
  onToggle(): void;
}) {
  return (
    <label
      className={`flex min-h-11 items-center gap-2 text-xs ${disabled && !selected ? "text-ink-muted" : ""}`}
    >
      <input
        type="checkbox"
        checked={selected}
        disabled={disabled && !selected}
        onChange={onToggle}
        className="size-4 accent-moss"
      />
      Compare
    </label>
  );
}
