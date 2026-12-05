import { apiBaseUrl } from "../../../lib/api";

export type TelemetryKind =
  | "impression"
  | "open"
  | "like"
  | "dislike"
  | "map_click"
  | "listing_click"
  | "share"
  | "chosen";

export interface TelemetryData {
  sessionId: string;
  areaId?: string;
  payload?: Record<string, unknown>;
}

const API_MAX_BATCH = 50;
const IDLE_FLUSH_MS = 3_000;

const queue: (TelemetryData & { kind: TelemetryKind })[] = [];
let flushScheduled = false;

export function flush(): void {
  flushScheduled = false;
  const url = `${apiBaseUrl()}/v1/agent/events`;
  while (queue.length > 0) {
    const items = queue.splice(0, API_MAX_BATCH);
    // text/plain keeps the beacon a simple request: no CORS preflight while the page closes.
    navigator.sendBeacon(url, new Blob([JSON.stringify({ items })], { type: "text/plain" }));
  }
}

export function track(kind: TelemetryKind, data: TelemetryData): void {
  queue.push({ kind, ...data });
  if (flushScheduled) return;
  flushScheduled = true;
  if (typeof requestIdleCallback === "function") requestIdleCallback(flush, { timeout: IDLE_FLUSH_MS });
  else setTimeout(flush, IDLE_FLUSH_MS);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}
