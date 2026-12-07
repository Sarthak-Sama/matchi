"use client";
import { useCallback, useSyncExternalStore } from "react";

export const MAX_COMPARE = 3;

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
  const retain = useCallback((keep: string[]) => {
    const next = selected.filter((s) => keep.includes(s));
    if (next.length !== selected.length) set(next);
  }, []);
  return { selected: ids, toggle, clear, retain };
}
