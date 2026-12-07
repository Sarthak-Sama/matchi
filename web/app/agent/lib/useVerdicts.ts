"use client";
import { useEffect, useState } from "react";
import { agentApi } from "./client";
import type { Comparison, ShortlistItem } from "./types";

export type VerdictsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; byId: Record<string, Comparison> };

/** The engine's pairwise answer for each other area against the first one picked. */
export function useVerdicts(
  sessionId: string | null,
  items: readonly ShortlistItem[],
): VerdictsState {
  const [state, setState] = useState<VerdictsState>({ status: "loading" });
  const key = items.map((item) => item.localityId).join("|");
  useEffect(() => {
    const [first, ...others] = key.split("|");
    if (!sessionId || !first || others.length === 0) return;
    let active = true;
    setState({ status: "loading" });
    Promise.all(others.map((other) => agentApi.compare(sessionId, first, other)))
      .then((responses) => {
        if (!active) return;
        const byId = Object.fromEntries(responses.map((r) => [r.result.b, r.result]));
        setState({ status: "ready", byId });
      })
      .catch(() => {
        if (active) setState({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [sessionId, key]);
  return state;
}
