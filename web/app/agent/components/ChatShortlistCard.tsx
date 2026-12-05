"use client";
import { areaName } from "../lib/evidence";
import { minutesRangeLabel, rentRangeLabel } from "../lib/derive";
import type { ShortlistItem } from "../lib/types";
import { linkBtn } from "./ui";

/** Phones have no shortlist pane, so the top three sit in the conversation under the latest reply. */
export function ChatShortlistCard({
  shortlist,
  onSeeAll,
}: {
  shortlist: readonly ShortlistItem[];
  onSeeAll: () => void;
}) {
  if (shortlist.length === 0) return null;
  return (
    <section aria-label="Top of your shortlist" className="border border-line bg-paper-soft p-4 lg:hidden">
      <ol className="tnum divide-y divide-line">
        {shortlist.slice(0, 3).map((item, i) => {
          const commute =
            item.commuteMinutes === null
              ? null
              : item.commuteRange
                ? minutesRangeLabel(item.commuteRange)
                : `${Math.round(item.commuteMinutes)} min`;
          return (
            <li key={item.localityId} className="flex items-baseline gap-3 py-2 first:pt-0">
              <span className="w-4 text-xs text-ink-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{areaName(item)}</span>
              <span className="text-xs text-ink-muted">
                {rentRangeLabel(item.rentRange)}
                {commute && ` · ${commute}`}
              </span>
            </li>
          );
        })}
      </ol>
      <button className={`${linkBtn} mt-2 min-h-11`} onClick={onSeeAll}>
        See all {shortlist.length}
      </button>
    </section>
  );
}
