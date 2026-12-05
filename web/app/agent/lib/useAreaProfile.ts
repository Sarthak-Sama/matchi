"use client";
import { useEffect, useState } from "react";
import { agentApi } from "./client";
import type { AreaProfile } from "./types";

export type AreaProfileState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; profile: AreaProfile };

/** The profile never changes within a data release, so an opened area is fetched once per page load. */
const cache = new Map<string, AreaProfile>();

/** Fetches an area's daily-life and resident figures when it is opened. A failure never throws into the sheet. */
export function useAreaProfile(localityId: string | undefined): AreaProfileState {
  const [fetched, setFetched] = useState<{ id: string; state: AreaProfileState } | null>(null);
  useEffect(() => {
    if (!localityId || cache.has(localityId)) return;
    let active = true;
    agentApi
      .areaProfile(localityId)
      .then((profile) => {
        cache.set(localityId, profile);
        if (active) setFetched({ id: localityId, state: { status: "ready", profile } });
      })
      .catch(() => {
        if (active) setFetched({ id: localityId, state: { status: "error" } });
      });
    return () => {
      active = false;
    };
  }, [localityId]);
  if (!localityId) return { status: "idle" };
  const hit = cache.get(localityId);
  if (hit) return { status: "ready", profile: hit };
  return fetched?.id === localityId ? fetched.state : { status: "loading" };
}
