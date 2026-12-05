"use client";
import { useEffect, useRef, useState } from "react";
import { describeShortlistChange, rankDeltas } from "./derive";
import type { ShortlistItem } from "./types";
/** `sessionId` restarts the comparison: a new session's first shortlist is not a change to the last one. */
export function useRankChanges(list: readonly ShortlistItem[], sessionId?: string | null) {
  const previous = useRef<readonly ShortlistItem[]>([]);
  const lastSession = useRef(sessionId);
  const [deltas, setDeltas] = useState<Record<string, number | "New">>({});
  const [summary, setSummary] = useState("");
  const [newTop, setNewTop] = useState(false);
  const signature = list.map((s) => s.localityId).join("|");
  useEffect(() => {
    const prev = previous.current;
    previous.current = list;
    if (lastSession.current !== sessionId) {
      lastSession.current = sessionId;
      setSummary("");
      setDeltas({});
      setNewTop(false);
      return;
    }
    if (!list.length) setSummary("");
    const prevIds = prev.map((s) => s.localityId);
    if (!prev.length || !list.length || prevIds.join("|") === signature) return;
    setDeltas(rankDeltas(prevIds, signature.split("|")));
    setNewTop(prev[0]!.localityId !== list[0]!.localityId);
    setSummary(describeShortlistChange(prev, list));
    const badges = setTimeout(() => setDeltas({}), 4000);
    const pill = setTimeout(() => setNewTop(false), 3000);
    return () => {
      clearTimeout(badges);
      clearTimeout(pill);
    };
    // Names are read only when the ordered ids change; new result objects must not reset the badge timer.
  }, [signature, sessionId]);
  return { deltas, summary, newTop };
}
