"use client";
import { useEffect, useRef, useState } from "react";
import { describeShortlistChange, rankDeltas } from "./derive";
import type { ShortlistItem } from "./types";

/** `sessionId` restarts the comparison: a new session's first shortlist is not a change to the last one. */
export function useRankChanges(list: readonly ShortlistItem[], sessionId: string | null) {
  const previous = useRef<readonly ShortlistItem[]>([]);
  const lastSession = useRef(sessionId);
  const [deltas, setDeltas] = useState<Record<string, number | "New">>({});
  const [summary, setSummary] = useState("");
  const [newTop, setNewTop] = useState(false);
  const ids = list.map((s) => s.localityId);
  const signature = ids.join("|");
  function clear() {
    setSummary("");
    setDeltas({});
    setNewTop(false);
  }
  useEffect(() => {
    const prev = previous.current;
    previous.current = list;
    if (lastSession.current !== sessionId) {
      lastSession.current = sessionId;
      clear();
      return;
    }
    if (list.length === 0) setSummary("");
    const prevIds = prev.map((s) => s.localityId);
    if (prev.length === 0 || list.length === 0 || prevIds.join("|") === signature) return;
    setDeltas(rankDeltas(prevIds, ids));
    setNewTop(prev[0]!.localityId !== list[0]!.localityId);
    setSummary(describeShortlistChange(prev, list));
    const badges = setTimeout(() => setDeltas({}), 4000);
    const pill = setTimeout(() => setNewTop(false), 3000);
    return () => {
      clearTimeout(badges);
      clearTimeout(pill);
    };
  }, [signature, sessionId]);
  return { deltas, summary, newTop };
}
