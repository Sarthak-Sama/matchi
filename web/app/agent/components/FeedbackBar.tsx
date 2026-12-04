"use client";
import { useState } from "react";
import { REASON_LABELS, areaName, type Reason } from "../lib/evidence";
import type { ShortlistItem } from "../lib/types";
import { btn, linkBtn } from "./ui";

export type { Reason };
export type FeedbackKind = "like" | "not_for_me" | "hide" | "pin";

const REASONS = Object.keys(REASON_LABELS) as Reason[];

/** Love it, Not for me (then one tap for why), Hide and Pin for one card. */
export function FeedbackBar({
  item,
  onFeedback,
  pinned,
  disabled = false,
}: {
  item: ShortlistItem;
  onFeedback(kind: FeedbackKind, reason?: Reason): void;
  pinned: boolean;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const name = areaName(item);

  if (asking) {
    return (
      <div role="group" aria-label={`Why is ${name} not for you?`} className="space-y-2">
        <p className="text-xs text-ink-muted">What put you off?</p>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((reason) => (
            <button
              key={reason}
              className={btn}
              disabled={disabled}
              onClick={() => {
                setAsking(false);
                onFeedback("not_for_me", reason);
              }}
            >
              {REASON_LABELS[reason]}
            </button>
          ))}
          <button
            className={linkBtn}
            disabled={disabled}
            onClick={() => {
              setAsking(false);
              onFeedback("not_for_me");
            }}
          >
            Just not for me
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className={btn} disabled={disabled} onClick={() => onFeedback("like")}>
        ♥ Love it
      </button>
      <button className={btn} disabled={disabled} onClick={() => setAsking(true)}>
        Not for me
      </button>
      <button
        className={`${linkBtn} min-h-11 px-1`}
        disabled={disabled}
        aria-label={`Hide ${name}`}
        onClick={() => onFeedback("hide")}
      >
        Hide
      </button>
      <button
        className={`${linkBtn} min-h-11 px-1`}
        aria-pressed={pinned}
        aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
        onClick={() => onFeedback("pin")}
      >
        {pinned ? "Pinned" : "Pin"}
      </button>
    </div>
  );
}
