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

export function useWatches(sessionId: string) {
  const [view, setView] = useState<WatchesView | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [busy, setBusy] = useState(false);
  // What was tapped last, so its own button can say how it went.
  const [last, setLast] = useState<{ target: string; error: string | null } | null>(null);
  const loadedAt = useRef(0);
  const path = `/v1/agent/session/${encodeURIComponent(sessionId)}/homes/watches`;

  const connect = useCallback(
    async (watching: WatchesView) => {
      const state = alertsNow(watching.alertKey);
      if (state !== "allowed") return setAlerts(state);
      if (!isWatching(watching)) return setAlerts(null);
      try {
        await connectAlerts(sessionId, watching.alertKey!);
        setAlerts("on");
      } catch {
        setAlerts("failed");
      }
    },
    [sessionId],
  );

  const load = useCallback(async () => {
    loadedAt.current = Date.now();
    try {
      const loaded = await requestJson<WatchesView>("GET", path);
      setView(loaded);
      // A browser may have changed its address since the last visit.
      await connect(loaded);
    } catch {
      // Watching is an extra. Without it the homes still show.
    }
  }, [path, connect]);

  useEffect(() => {
    void load();
    const onShow = () => {
      if (!document.hidden && Date.now() - loadedAt.current > REFRESH_MS) void load();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [load]);

  const send = useCallback(
    async (method: "PUT" | "DELETE", target: string, name: string) => {
      const asked = method === "PUT" ? askPermission(view) : Promise.resolve();
      setBusy(true);
      try {
        const changed = await requestJson<WatchesView>(method, `${path}/${target}`);
        setView(changed);
        await asked.catch(() => undefined);
        await connect(changed);
        setLast({ target: name, error: null });
      } catch (error) {
        setLast({ target: name, error: messageOf(error) });
      } finally {
        setBusy(false);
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
    busy,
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
