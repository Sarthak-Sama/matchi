"use client";
import { useState } from "react";
import { trackArea } from "../lib/areaEvents";
import { areaName } from "../lib/evidence";
import { listingsSearchUrl } from "../lib/format";
import type { Evidence, ShortlistItem } from "../lib/types";
import { MAX_COMPARE } from "../lib/useCompare";
import { ExternalLinkIcon } from "../../components/icons";
import { btn } from "./ui";

export function AreaActions({
  item,
  index,
  sessionId,
  layout,
  disabled,
  prefer,
  neighbour,
  comparedIds,
  onPrefer,
  onWhyNot,
  onToggleCompare,
}: {
  item: ShortlistItem;
  index: number;
  sessionId: string | null;
  layout: string | undefined;
  disabled: boolean;
  prefer: Evidence | null;
  neighbour: ShortlistItem | undefined;
  comparedIds: readonly string[];
  onPrefer: (evidence: Evidence) => void;
  onWhyNot: () => void;
  onToggleCompare: () => void;
}) {
  const [chosen, setChosen] = useState(false);
  const picked = comparedIds.includes(item.localityId);
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="grid grid-cols-2 gap-2">
        <a
          className={btn}
          href={listingsSearchUrl(item.nameJa, layout)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackArea("listing_click", sessionId, item.localityId)}
        >
          Find listings
          <ExternalLinkIcon className="size-3" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <button
          className={btn}
          disabled={chosen}
          aria-pressed={chosen}
          onClick={() => {
            setChosen(true);
            trackArea("chosen", sessionId, item.localityId);
          }}
        >
          {chosen ? "Noted, thanks" : "I’d live here"}
        </button>
      </div>
      {prefer && neighbour && (
        <button className={`${btn} w-full`} disabled={disabled} onClick={() => onPrefer(prefer)}>
          Prefer over {areaName(neighbour)}
        </button>
      )}
      {index !== 0 && (
        <button className={`${btn} w-full`} disabled={disabled} onClick={onWhyNot}>
          Why isn’t this #1?
        </button>
      )}
      <button
        className={`${btn} w-full`}
        aria-pressed={picked}
        disabled={!picked && comparedIds.length >= MAX_COMPARE}
        onClick={onToggleCompare}
      >
        {picked ? "Remove from comparison" : "Add to comparison"}
      </button>
      {comparedIds.length >= 2 && (
        <p className="text-xs text-ink-muted">
          {comparedIds.length} areas picked. Close this to see them side by side.
        </p>
      )}
    </div>
  );
}
