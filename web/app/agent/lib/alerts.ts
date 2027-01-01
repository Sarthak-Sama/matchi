import { requestJson } from "../../../lib/api";

// Whether this browser can be sent an alert, and why not.
export type Alerts =
  "on" | "off" | "blocked" | "unsupported" | "home_screen" | "unavailable" | "failed";

function isAppleMobile(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac.
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** What is known without asking anyone. "off" is the only one that a question can change. */
export function alertsNow(alertKey: string | null): Exclude<Alerts, "on" | "failed"> | "allowed" {
  if (alertKey === null) return "unavailable";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window))
    return isAppleMobile() ? "home_screen" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" ? "allowed" : "off";
}

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

const isSameKey = (used: ArrayBuffer | null, key: Uint8Array): boolean =>
  used !== null && new Uint8Array(used).join() === key.join();

/** Gives the server this browser's address. The person has already said yes. */
export async function connectAlerts(sessionId: string, alertKey: string): Promise<void> {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytesOf(alertKey);
  let subscription = await pushManager.getSubscription();
  // An address made for another key can't be used with this one.
  if (subscription && !isSameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const { endpoint, keys } = subscription.toJSON();
  const path = `/v1/agent/session/${encodeURIComponent(sessionId)}/push`;
  await requestJson<undefined>("POST", path, { endpoint, keys });
}

const WHEN_BACK = "I’ll show you here when you come back.";

export const ALERT_LINES: Record<Alerts, string> = {
  on: "I’ll send an alert to this browser when a room comes up.",
  off: `Alerts are off in this browser. ${WHEN_BACK}`,
  blocked: `This browser blocks alerts from Matchi. ${WHEN_BACK} You can allow alerts in the browser’s settings for this site.`,
  unsupported: `This browser can’t receive alerts. ${WHEN_BACK}`,
  home_screen: `On iPhone and iPad, alerts need Matchi on your Home Screen: tap Share, then Add to Home Screen. Until then, ${WHEN_BACK}`,
  unavailable: `Alerts aren’t available here. ${WHEN_BACK}`,
  failed: `I couldn’t turn on alerts in this browser. ${WHEN_BACK}`,
};
