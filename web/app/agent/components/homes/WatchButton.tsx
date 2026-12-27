"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { HomeCard } from "@tokyo/shared";

import { ALERT_LINES } from "../../lib/alerts";
import { useWatches, type Watches } from "../../lib/useWatches";
import { btn } from "../ui";

const WatchesContext = createContext<Watches | null>(null);

export function WatchesProvider({
  sessionId,
  children,
}: {
  sessionId: string;
  children: ReactNode;
}) {
  return <WatchesContext value={useWatches(sessionId)}>{children}</WatchesContext>;
}

export const useWatchesContext = (): Watches | null => useContext(WatchesContext);

// How the last tap on this button went. Mounted before it has words, so screen readers hear them.
export function WatchResult({ target, done }: { target: string; done: string }) {
  const watches = useWatchesContext();
  const last = watches?.last?.target === target ? watches.last : null;
  const alerts = watches?.alerts;
  return (
    <p role="status" className="mt-1 text-[13px] text-ink-muted empty:hidden">
      {last?.error}
      {last && !last.error && done}
      {last && !last.error && done && alerts && ` ${ALERT_LINES[alerts]}`}
    </p>
  );
}

/** Watches one house for a room. Shows nothing for a home Matchi can't look at again itself. */
export function WatchButton({ card }: { card: HomeCard }) {
  const { houseId, name } = card;
  const watches = useWatchesContext();
  if (!watches?.view || !card.isCrawled) return null;
  const isWatched = watches.view.houses.some((house) => house.houseId === houseId);
  return (
    <div>
      <button
        type="button"
        className={btn}
        disabled={watches.busy}
        aria-label={isWatched ? `Stop watching ${name}` : `Watch ${name}`}
        onClick={() => void (isWatched ? watches.stop(houseId) : watches.watch(houseId))}
      >
        {isWatched ? "Stop watching" : "Watch this house"}
      </button>
      <WatchResult target={houseId} done={isWatched ? "Watching." : ""} />
    </div>
  );
}
