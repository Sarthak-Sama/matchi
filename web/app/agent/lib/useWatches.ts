"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WatchesView } from "@tokyo/shared";

import { requestJson } from "../../../lib/api";
import { alertsNow, connectAlerts, type Alerts } from "./alerts";
import { messageOf } from "./errors";

const REFRESH_MS = 60_000;

const isWatching = ({ houses, top3 }: WatchesView): boolean => houses.length > 0 || top3;

// Browsers only show the question straight after a tap, so this comes before anything is awaited.
// A question that is closed without an answer leaves the permission as it was.
async function askPermission(view: WatchesView | null): Promise<void> {
  if (view && alertsNow(view.alertKey) === "off") await Notification.requestPermission();
}

// Without a session there is nothing to watch for yet.
export function useWatches(sessionId: string | null) {
  const [view, setView] = useState<WatchesView | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  // What was tapped last, so its own button can say how it went.
  const [last, setLast] = useState<{ target: string; error: string | null } | null>(null);
  const loadedAt = useRef(0);
  // One change at a time. The buttons stay enabled, because disabling one takes the focus from it.
  const busy = useRef(false);
  const path = sessionId && `/v1/agent/session/${encodeURIComponent(sessionId)}/homes/watches`;
  // An answer about the conversation before this one is dropped.
  const current = useRef(path);

  const connect = useCallback(
    async (watching: WatchesView) => {
      const state = alertsNow(watching.alertKey);
      if (state !== "allowed") return setAlerts(state);
      if (!isWatching(watching)) return setAlerts(null);
      try {
        await connectAlerts(sessionId!, watching.alertKey!);
        setAlerts("on");
      } catch {
        setAlerts("failed");
      }
    },
    [sessionId],
  );

  const load = useCallback(async () => {
    if (!path) return;
    loadedAt.current = Date.now();
    try {
      const loaded = await requestJson<WatchesView>("GET", path);
      if (current.current !== path) return;
      setView(loaded);
      // A browser may have changed its address since the last visit.
      await connect(loaded);
    } catch {
      // Watching is an extra. Without it the homes still show.
    }
  }, [path, connect]);

  useEffect(() => {
    current.current = path;
    setView(null);
    setAlerts(null);
    setLast(null);
    void load();
    const onShow = () => {
      if (!document.hidden && Date.now() - loadedAt.current > REFRESH_MS) void load();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [path, load]);

  const send = useCallback(
    async (method: "PUT" | "DELETE", target: string, name: string) => {
      if (busy.current || !path) return;
      busy.current = true;
      const asked = method === "PUT" ? askPermission(view) : Promise.resolve();
      try {
        const changed = await requestJson<WatchesView>(method, `${path}/${target}`);
        if (current.current !== path) return;
        setView(changed);
        await asked.catch(() => undefined);
        await connect(changed);
        setLast({ target: name, error: null });
      } catch (error) {
        setLast({ target: name, error: messageOf(error) });
      } finally {
        busy.current = false;
      }
    },
    [path, view, connect],
  );

  const turnOnAlerts = useCallback(async () => {
    if (!view) return;
    await askPermission(view).catch(() => undefined);
    await connect(view);
  }, [view, connect]);

  return {
    view,
    alerts,
    last,
    // A house id, or "top3".
    watch: (target: string) => send("PUT", target, target),
    stop: (target: string) => send("DELETE", target, target),
    // For a house its site no longer shows.
    stopById: (watchId: string) => send("DELETE", `by-id/${watchId}`, watchId),
    turnOnAlerts,
  };
}

export type Watches = ReturnType<typeof useWatches>;
