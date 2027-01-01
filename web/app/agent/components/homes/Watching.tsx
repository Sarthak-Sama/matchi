"use client";
import { useRef } from "react";
import { WATCH_KEEP_DAYS, type WatchesView, type WatchNews } from "@tokyo/shared";

import { ExternalLinkIcon } from "../../../components/icons";
import { JaText } from "../../../components/JaText";
import { ALERT_LINES } from "../../lib/alerts";
import { yen } from "../../lib/format";
import { plural, timeAgo } from "../../lib/homes";
import { btn, linkBtn } from "../ui";
import { useWatchesContext, WatchResult } from "./WatchButton";

const UNNAMED = "A home you asked me to watch for";

function NewsLine({
  item,
  now,
  onOpenToAsk,
}: {
  item: WatchNews;
  now: number;
  onOpenToAsk: (houseId: string) => void;
}) {
  const { houseId, name } = item;
  return (
    <li className="py-2 text-[13.5px] leading-relaxed">
      <span className="font-semibold">
        <JaText text={item.name ?? UNNAMED} />
      </span>
      <span className="tnum text-ink-muted">
        {item.monthlyYen !== null && ` · ${yen(item.monthlyYen)} a month`} · came up{" "}
        {timeAgo(item.at, now)}
        {item.stillOpen === false && " · taken since"}
      </span>
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="ml-2 inline-flex min-h-11 items-center gap-1 font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
      >
        Open its page
        <ExternalLinkIcon className="size-3" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
      {houseId && item.stillOpen !== false && (
        <button
          type="button"
          className="ml-3 min-h-11 font-semibold text-moss underline decoration-line-strong underline-offset-[3px]"
          aria-label={`Message to send about ${name ?? "this home"}`}
          onClick={() => onOpenToAsk(houseId)}
        >
          Message to send
        </button>
      )}
    </li>
  );
}

/** What came up while the person was away. Goes at the top of the homes. */
export function WhatCameUp({
  now,
  onOpenToAsk,
}: {
  now: number;
  onOpenToAsk: (houseId: string) => void;
}) {
  const news = useWatchesContext()?.view?.news ?? [];
  if (news.length === 0) return null;
  return (
    <section aria-label="What came up" className="border-l-2 border-moss pl-3">
      <h3 className="text-sm font-semibold">Came up while I was watching</h3>
      <ul className="divide-y divide-line">
        {news.map((item) => (
          <NewsLine key={item.id} item={item} now={now} onOpenToAsk={onOpenToAsk} />
        ))}
      </ul>
    </section>
  );
}

function watchingLine({ houses, top3, lastLookedAt }: WatchesView, now: number): string {
  const count = houses.length === 0 ? "" : plural(houses.length, "house");
  const top = top3 ? "anything that would enter your top 3" : "";
  const looked = lastLookedAt === null ? "" : ` Last looked ${timeAgo(lastLookedAt, now)}.`;
  return `Watching ${[count, top].filter(Boolean).join(", and ")}.${looked}`;
}

/** What Matchi is watching, how it will tell the person, and how to stop. */
export function Watching({ now }: { now: number }) {
  const watches = useWatchesContext();
  const title = useRef<HTMLHeadingElement>(null);
  if (!watches?.view) return null;
  const { view, alerts } = watches;
  const { houses, top3 } = view;
  const isWatching = houses.length > 0 || top3;
  return (
    <section aria-label="Watching" className="mt-8 text-sm leading-relaxed">
      <h3 ref={title} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">
        Keep watching for you
      </h3>
      <p className="mt-1">
        {isWatching ? watchingLine(view, now) : "I can tell you when a better home comes up."}
      </p>
      {houses.length > 0 && (
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {houses.map(({ watchId, name, url }) => (
            <li key={watchId} className="flex items-center justify-between gap-3">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 min-w-0 items-center underline decoration-line-strong underline-offset-[3px]"
              >
                <JaText text={name ?? new URL(url).hostname} />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              <button
                type="button"
                className={`${linkBtn} min-h-11 shrink-0 px-1`}
                aria-label={`Stop watching ${name ?? "this house"}`}
                onClick={() => {
                  // This row goes away, and the focus must not go with it.
                  title.current?.focus();
                  void watches.stopById(watchId);
                }}
              >
                Stop
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className={`${btn} mt-3`}
        onClick={() => void (top3 ? watches.stop("top3") : watches.watch("top3"))}
      >
        {top3 ? "Stop watching my top 3" : "Watch for homes that would enter my top 3"}
      </button>
      <WatchResult target="top3" done="" />
      {isWatching && (
        <div className="mt-2 text-[13px] text-ink-muted">
          {alerts && <p>{ALERT_LINES[alerts]}</p>}
          {(alerts === "off" || alerts === "failed") && (
            <button
              type="button"
              className={`${linkBtn} min-h-11`}
              onClick={() => void watches.turnOnAlerts()}
            >
              Turn on alerts
            </button>
          )}
          <p>
            This chat is kept while I watch, for up to {WATCH_KEEP_DAYS} days after your last visit.
          </p>
        </div>
      )}
    </section>
  );
}
