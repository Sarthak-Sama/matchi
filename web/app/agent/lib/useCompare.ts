"use client";
import { useCallback, useSyncExternalStore } from "react";

export const MAX_COMPARE = 3;

// One selection for the whole page, so the cards, the sheet and the compare view agree.
let selected: string[] = [];
const listeners = new Set<() => void>();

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
    () => [],
  );
  const toggle = useCallback((id: string) => {
    if (selected.includes(id)) set(selected.filter((s) => s !== id));
    else if (selected.length < MAX_COMPARE) set([...selected, id]);
  }, []);
  const clear = useCallback(() => set([]), []);
  return { selected: ids, toggle, clear };
}
