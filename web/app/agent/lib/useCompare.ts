"use client";
import { useCallback, useSyncExternalStore } from "react";

export const MAX_COMPARE = 3;

// One selection for the whole page, so the cards, the sheet and the compare view agree.
let selected: string[] = [];
const listeners = new Set<() => void>();
// The server snapshot must be the same object on every call, or React re-renders forever.
const NONE: string[] = [];

function set(next: string[]) {
  selected = next;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The areas picked for the side-by-side view, at most three; adding a fourth is ignored. */
export function useCompare() {
  const ids = useSyncExternalStore(
    subscribe,
    () => selected,
    () => NONE,
  );
  const toggle = useCallback((id: string) => {
    if (selected.includes(id)) set(selected.filter((s) => s !== id));
    else if (selected.length < MAX_COMPARE) set([...selected, id]);
  }, []);
  const clear = useCallback(() => set([]), []);
  /** Drops picks that left the page (shortlist changed, session replaced) so they stop counting toward the cap. */
  const retain = useCallback((keep: string[]) => {
    const next = selected.filter((s) => keep.includes(s));
    if (next.length !== selected.length) set(next);
  }, []);
  return { selected: ids, toggle, clear, retain };
}
