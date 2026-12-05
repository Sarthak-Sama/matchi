"use client";
import { useCallback, useEffect, useState } from "react";
import { readSessionList, writeSessionList } from "./storage";
import type { ShortlistItem } from "./types";

const HIDDEN_KEY = "matchi.agent.hidden";
const PINNED_KEY = "matchi.agent.pinned";

/** Hidden and pinned cards are a per-session, per-browser choice; they are not engine state. */
export function useCardPrefs(sessionId: string | null) {
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [pinned, setPinned] = useState<ShortlistItem[]>([]);

  useEffect(() => {
    if (!sessionId) return;
    setHiddenIds(readSessionList<string>(HIDDEN_KEY, sessionId));
    setPinned(readSessionList<ShortlistItem>(PINNED_KEY, sessionId));
  }, [sessionId]);

  const hide = useCallback(
    (id: string, on: boolean) => {
      if (!sessionId) return;
      setHiddenIds((current) => {
        const others = current.filter((x) => x !== id);
        const next = on ? [...others, id] : others;
        writeSessionList(HIDDEN_KEY, sessionId, next);
        return next;
      });
    },
    [sessionId],
  );

  const togglePin = useCallback(
    (item: ShortlistItem) => {
      if (!sessionId) return;
      setPinned((current) => {
        const isPinned = current.some((x) => x.localityId === item.localityId);
        const next = isPinned
          ? current.filter((x) => x.localityId !== item.localityId)
          : [...current, item];
        writeSessionList(PINNED_KEY, sessionId, next);
        return next;
      });
    },
    [sessionId],
  );

  return { hiddenIds, pinned, hide, togglePin };
}
