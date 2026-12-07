"use client";
import type { ComponentProps } from "react";
import { areaName, type FeedbackKind, type Reason } from "../lib/evidence";
import {
  chanceLabel,
  commuteLabel,
  highlightLine,
  matchLabel,
  rentRangeLabel,
  tradeoffLine,
} from "../lib/derive";
import { percent } from "../lib/format";
import type { AreaSafety, ShortlistItem } from "../lib/types";
import { AreaMapLink } from "./AreaMapLink";
import { FeedbackBar } from "./FeedbackBar";
import { linkBtn } from "./ui";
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
          {item.commuteMinutes === null ? (
            <>
              —{" "}
              <span className="text-xs font-normal text-ink-muted">
                Ranked without a commute yet
              </span>
            </>
          ) : (
            commuteLabel(item.commuteMinutes, item.commuteRange)
          )}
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

function RankDelta({ delta }: { delta: number | "New" }) {
  if (delta === 0) return null;
  if (delta === "New") return <span className="font-mono text-xs text-vermilion-deep">New</span>;
  const moved = delta > 0 ? "▲" : "▼";
  const tone = delta > 0 ? "text-moss" : "text-brick";
  return <span className={`font-mono text-xs ${tone}`}>{`${moved}${Math.abs(delta)}`}</span>;
}

export function AreaCard({
  item,
  index,
  list,
  sessionId,
  locked,
  onDetails,
  delta,
  tags = [],
  pinned,
  onFeedback,
  compare,
}: {
  item: ShortlistItem;
  /** Position in the shortlist; -1 for a pinned area that has since left it. */
  index: number;
  list: readonly ShortlistItem[];
  sessionId: string | null;
  /** A turn is running, so feedback is paused. */
  locked: boolean;
  onDetails: () => void;
  delta?: number | "New";
  /** Pareto readings this area stands for ("Cheapest", "Closest", "Balanced alternative"). */
  tags?: string[];
  pinned: boolean;
  onFeedback: (kind: FeedbackKind, reason?: Reason) => void;
  compare: ComponentProps<typeof CompareToggle>;
}) {
  const highlight = highlightLine(item, list);
  const tradeoff = list[0] ? tradeoffLine(item, list[0]) : "";
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="label-utility mb-2 text-[10px] text-ink-muted">
            <span className="font-mono">{index < 0 ? "Pinned" : index + 1}</span>
            {index === 0 ? " · Top pick" : ""}
          </p>
          <h3 className="font-serif text-[1.35rem] leading-tight">{areaName(item)}</h3>
          <p className="mt-1 text-xs text-ink-muted">
            {item.nameJa !== areaName(item) && (
              <>
                <span lang="ja">{item.nameJa}</span>
                {" · "}
              </>
            )}
            {item.wardNameEn}
          </p>
        </div>
        {delta !== undefined && <RankDelta delta={delta} />}
      </div>
      {tags.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Other ways to read the answer">
          {tags.map((tag) => (
            <li key={tag} className="border border-moss px-1.5 py-0.5 text-[11px] text-moss">
              {tag}
            </li>
          ))}
        </ul>
      )}
      <AreaFacts item={item} />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        {item.nearestStation && (
          <p className="text-xs text-ink-muted">
            Near {item.nearestStation.nameEn ?? item.nearestStation.nameJa}
          </p>
        )}
        <AreaMapLink item={item} sessionId={sessionId} />
      </div>
      <SafetyChips safety={item.safety} />
      <p className="mt-3 text-[13px] leading-relaxed">{highlight || tradeoff}</p>
      {highlight && tradeoff && (
        <p className="mt-1 text-xs text-ink-muted">Against the top pick: {tradeoff}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-[11px] text-moss"
          title={`Chance this is your best fit: ${chanceLabel(item.pBest)}`}
        >
          {matchLabel(item, list)}
        </p>
        {(item.confidence.rent !== "near_price_point" || item.confidence.access === "low") && (
          <span className="text-[11px] text-ink-muted">Rough estimate</span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <FeedbackBar item={item} onFeedback={onFeedback} pinned={pinned} disabled={locked} />
        <CompareToggle {...compare} />
        <button
          className={`${linkBtn} min-h-11 px-1 text-right`}
          onClick={onDetails}
          aria-label={`Details for ${areaName(item)}`}
        >
          Details ›
        </button>
      </div>
    </>
  );
}
