// One message to one browser, through the push service that browser named. The address is a secret:
// nothing here logs it or puts it in an error.
import { isPushEndpoint } from "@tokyo/shared/server";
import { generateRequestDetails, setVapidDetails, type RequestDetails } from "web-push";

import type { Message } from "./templates.js";

export interface PushKeys {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface Browser {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// "unknown": it may have arrived, so it must not be sent again.
export type Delivery = "accepted" | "gone" | "refused" | "not_taken" | "unknown";

const TIMEOUT_MS = 10_000;
// News of a room is no use a day later.
const KEEP_SECONDS = 24 * 60 * 60;
const NEVER_LEFT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** Null when alerts are switched off or have no working keys. */
export function pushKeys(env: NodeJS.ProcessEnv = process.env): PushKeys | null {
  const { ALERTS_ENABLED, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = env;
  if (ALERTS_ENABLED !== "1") return null;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return null;
  try {
    setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  } catch {
    console.error("The VAPID settings are not valid, so no alerts are sent");
    return null;
  }
  return {
    subject: VAPID_SUBJECT,
    publicKey: VAPID_PUBLIC_KEY,
    privateKey: VAPID_PRIVATE_KEY,
  };
}

function outcomeOf(status: number): Delivery {
  if (status >= 200 && status < 300) return "accepted";
  if (status === 404 || status === 410) return "gone";
  return status === 429 || status >= 500 ? "not_taken" : "refused";
}

const codeOf = (error: unknown): unknown =>
  error instanceof Error && error.cause instanceof Error && "code" in error.cause
    ? error.cause.code
    : null;

export async function pushTo(
  browser: Browser,
  message: Message,
  keys: PushKeys,
  send: typeof fetch = fetch,
): Promise<Delivery> {
  const { endpoint, p256dh, auth } = browser;
  if (!isPushEndpoint(endpoint)) return "refused";
  let request: RequestDetails;
  try {
    request = generateRequestDetails(
      { endpoint, keys: { p256dh, auth } },
      JSON.stringify(message),
      { vapidDetails: keys, TTL: KEEP_SECONDS },
    );
  } catch {
    return "refused";
  }
  const headers = new Headers(
    Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
  );
  headers.delete("content-length");
  try {
    const response = await send(endpoint, {
      method: "POST",
      headers,
      body: new Uint8Array(request.body!),
      // A push service never needs one, and it could lead anywhere.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return outcomeOf(response.status);
  } catch (error) {
    return NEVER_LEFT.has(String(codeOf(error))) ? "not_taken" : "unknown";
  }
}
