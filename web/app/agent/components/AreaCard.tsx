"use client";
import type { ComponentProps } from "react";
import { areaName } from "../lib/evidence";
import { chanceLabel, highlightLine, matchLabel, tradeoffLine } from "../lib/derive";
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

function AreaTitle({
  item,
  index,
  delta,
}: {
  item: ShortlistItem;
  index: number;
  delta: number | "New" | undefined;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`grid min-h-7 min-w-7 place-items-center rounded-full px-1.5 text-xs font-bold ${index === 0 ? "bg-moss text-paper" : "bg-sage text-moss"}`}
          >
            {index < 0 ? "Pinned" : index + 1}
          </span>
          <h3 className="text-[1.35rem] font-semibold leading-tight tracking-tight">
            {areaName(item)}
          </h3>
          {index === 0 && <span className="text-xs font-semibold text-moss">Top pick</span>}
        </div>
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
  );
}

function ParetoTags({ tags }: { tags: string[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Other ways to read the answer">
      {tags.map((tag) => (
        <li key={tag} className="border border-moss px-1.5 py-0.5 text-xs text-moss">
          {tag}
        </li>
      ))}
    </ul>
  );
}

function AreaLocation({ item, sessionId }: { item: ShortlistItem; sessionId: string | null }) {
  return (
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
  );
}

function hasRoughEstimate({ confidence }: ShortlistItem): boolean {
  return confidence.rent !== "near_price_point" || confidence.access === "low";
}

function AreaVerdict({ item, list }: { item: ShortlistItem; list: readonly ShortlistItem[] }) {
  const highlight = highlightLine(item, list);
  const tradeoff = list[0] ? tradeoffLine(item, list[0]) : "";
  return (
    <>
      <p className="mt-3 text-[13px] leading-relaxed">{highlight || tradeoff}</p>
      {highlight && tradeoff && (
        <p className="mt-1 text-xs text-ink-muted">Against the top pick: {tradeoff}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-moss">
          {item.localityId !== list[0]?.localityId && `${matchLabel(item, list)} · `}
          {chanceLabel(item.pBest)} chance it’s your best fit
        </p>
        {hasRoughEstimate(item) && <span className="text-xs text-ink-muted">Rough estimate</span>}
      </div>
    </>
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
  index: number;
  list: readonly ShortlistItem[];
  sessionId: string | null;
  disabled: boolean;
  onDetails: () => void;
  delta?: number | "New";
  tags?: string[];
  pinned: boolean;
  onFeedback: ComponentProps<typeof FeedbackBar>["onFeedback"];
  compare: ComponentProps<typeof CompareToggle>;
}) {
  return (
    <>
      <AreaTitle item={item} index={index} delta={delta} />
      {tags.length > 0 && <ParetoTags tags={tags} />}
      <AreaFacts item={item} />
      <AreaLocation item={item} sessionId={sessionId} />
      <SafetyChips safety={item.safety} />
      <AreaVerdict item={item} list={list} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <FeedbackBar item={item} onFeedback={onFeedback} pinned={pinned} disabled={disabled} />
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
