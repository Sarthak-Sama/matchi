"use client";
import type { ComponentProps } from "react";
import { areaName } from "../lib/evidence";
import { chanceLabel, matchLabel, tradeoffLine, whyLine } from "../lib/derive";
import type { ShortlistItem } from "../lib/types";
import { AreaFacts, CompareToggle, SafetyChips } from "./AreaParts";
import { FeedbackBar } from "./FeedbackBar";
import { GoogleMapsLink } from "../../components/GoogleMapsLink";
import { trackArea } from "../lib/areaEvents";
import { linkBtn } from "./ui";

function RankDelta({ delta }: { delta: number | "New" }) {
  if (delta === "New") return <span className="font-mono text-xs text-vermilion-deep">New</span>;
  const colour = delta > 0 ? "text-moss" : "text-brick";
  return (
    <span className={`font-mono text-xs ${colour}`}>
      {delta > 0 ? "▲" : "▼"}
      {Math.abs(delta)}
    </span>
  );
}

export function AreaCard({
  item,
  index,
  list,
  sessionId,
  disabled,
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
  disabled: boolean;
  onDetails: () => void;
  delta?: number | "New";
  /** Pareto readings this area stands for ("Cheapest", "Closest", "Balanced alternative"). */
  tags?: string[];
  pinned: boolean;
  onFeedback: ComponentProps<typeof FeedbackBar>["onFeedback"];
  compare: ComponentProps<typeof CompareToggle>;
}) {
  const why = whyLine(item, list);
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
        {delta !== undefined && delta !== 0 && <RankDelta delta={delta} />}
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
        <GoogleMapsLink
          lat={item.lat}
          lon={item.lon}
          name={areaName(item)}
          onClick={() => trackArea("map_click", sessionId, item.localityId)}
        />
      </div>
      <SafetyChips safety={item.safety} />
      <p className="mt-3 text-[13px] leading-relaxed">{why}</p>
      {tradeoff && tradeoff !== why && (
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
        <FeedbackBar
          item={item}
          onFeedback={onFeedback}
          pinned={pinned}
          disabled={disabled}
        />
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
