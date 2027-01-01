import type { ConversationsView, MeView } from "@tokyo/shared";

import {
  begunSessionId,
  forgetBriefs,
  forgetEverything,
  unmarkBegun,
} from "../app/agent/lib/storage";
import { ApiClientError, apiBaseUrl, getJson, postJson, requestJson } from "./api";

export interface Memory {
  id: string;
  words: string;
  quote: string | null;
  sourceSession: string | null;
  createdAt: string;
}

export interface Passkey {
  id: string;
  createdAt: string | null;
}

const EXPORT_TIMEOUT_MS = 120_000;
const AFTER_SIGN_IN = "/account";

const hasCode = (err: unknown, ...codes: string[]): boolean =>
  err instanceof ApiClientError && codes.includes(err.code);

export const isSignedOut = (err: unknown): boolean =>
  hasCode(err, "SIGN_IN_REQUIRED", "UNAUTHORIZED");

const MESSAGES: Record<string, string> = {
  NETWORK_ERROR: "I couldn’t reach Matchi. Check your connection and try again.",
  TIMEOUT: "Matchi took too long to answer. Try again.",
  RATE_LIMITED: "That was a lot of tries in a short time. Wait a little, then try again.",
  VALIDATION_ERROR: "That doesn’t look like an email address.",
  MAIL_FAILED: "The email couldn’t be sent. Try again in a minute.",
  SIGN_IN_REQUIRED: "You’re signed out. Sign in again to see your account.",
  UNAUTHORIZED: "You’re signed out. Sign in again to see your account.",
  SESSION_NOT_FRESH: "To add a passkey, sign out and sign in again first.",
  PASSKEY_NOT_FOUND: "Matchi doesn’t know that passkey. Use an email link instead.",
};

// The API words these for the person, because it knows what they were doing or what their limit is.
const API_WORDS = new Set([
  "BILLING_UNAVAILABLE",
  "BILLING_DISABLED",
  "ALREADY_SUBSCRIBED",
  "NO_SUBSCRIPTION",
  "HOMES_NOT_IN_PLAN",
  "PLAN_LIMIT",
]);

export function accountMessage(err: unknown): string {
  if (!(err instanceof ApiClientError)) return "That didn’t work. Try again.";
  if (API_WORDS.has(err.code)) return err.message.replaceAll("'", "’");
  return MESSAGES[err.code] ?? "That didn’t work. Try again.";
}

export async function signedInEmail(): Promise<string | null> {
  const found = await getJson<{ user: { email: string } } | null>("/v1/auth/get-session");
  return found?.user.email ?? null;
}

export type Saved = "none" | "saved" | "failed";

// Puts the conversation this browser began in the account. The mark stays until that has worked,
// so a failed try loses nothing. It goes when the conversation is no longer there to save.
export async function saveBegun(): Promise<Saved> {
  const id = begunSessionId();
  if (!id) return "none";
  try {
    await requestJson<void>("POST", `/v1/agent/session/${encodeURIComponent(id)}/claim`);
  } catch (err) {
    if (!hasCode(err, "SESSION_NOT_FOUND")) return "failed";
    unmarkBegun(id);
    return "none";
  }
  unmarkBegun(id);
  return "saved";
}

export const askForLink = (email: string): Promise<unknown> =>
  postJson("/v1/auth/sign-in/magic-link", { email, callbackURL: AFTER_SIGN_IN });

export function finishLinkUrl(token: string, origin: string): string {
  const query = new URLSearchParams({
    token,
    callbackURL: `${origin}${AFTER_SIGN_IN}`,
    errorCallbackURL: `${origin}/sign-in`,
  });
  return `${apiBaseUrl()}/v1/auth/magic-link/verify?${query}`;
}

export async function continueWithGoogle(): Promise<void> {
  const { url } = await postJson<{ url: string }>("/v1/auth/sign-in/social", {
    provider: "google",
    callbackURL: AFTER_SIGN_IN,
  });
  window.location.assign(url);
}

export const canUsePasskeys = (): boolean =>
  typeof PublicKeyCredential === "function" &&
  "parseRequestOptionsFromJSON" in PublicKeyCredential &&
  "parseCreationOptionsFromJSON" in PublicKeyCredential;

export const isPasskeyCancelled = (err: unknown): boolean =>
  err instanceof DOMException && ["NotAllowedError", "AbortError"].includes(err.name);

async function asked(credential: Promise<Credential | null>): Promise<unknown> {
  const answer = (await credential) as PublicKeyCredential | null;
  if (!answer) throw new DOMException("No passkey was chosen", "NotAllowedError");
  return answer.toJSON();
}

export async function signInWithPasskey(): Promise<void> {
  const options = await getJson<PublicKeyCredentialRequestOptionsJSON>(
    "/v1/auth/passkey/generate-authenticate-options",
  );
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
  const response = await asked(navigator.credentials.get({ publicKey }));
  await postJson("/v1/auth/passkey/verify-authentication", { response });
  window.location.assign(AFTER_SIGN_IN);
}

export async function addPasskey(): Promise<void> {
  const options = await getJson<PublicKeyCredentialCreationOptionsJSON>(
    "/v1/auth/passkey/generate-register-options",
  );
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options);
  const response = await asked(navigator.credentials.create({ publicKey }));
  await postJson("/v1/auth/passkey/verify-registration", { response });
}

export const passkeys = (): Promise<Passkey[]> =>
  getJson<Passkey[]>("/v1/auth/passkey/list-user-passkeys");

export const removePasskey = (id: string): Promise<unknown> =>
  postJson("/v1/auth/passkey/delete-passkey", { id });

export const me = (): Promise<MeView> => getJson<MeView>("/v1/me");

// Both open a page of Stripe's.
async function openStripe(page: "checkout" | "portal"): Promise<void> {
  const { url } = await postJson<{ url: string }>(`/v1/billing/${page}`, {});
  window.location.assign(url);
}
export const goToPayment = (): Promise<void> => openStripe("checkout");
export const manageSubscription = (): Promise<void> => openStripe("portal");

export const conversations = async (): Promise<ConversationsView["sessions"]> =>
  (await getJson<ConversationsView>("/v1/me/sessions")).sessions;

export const memories = async (): Promise<Memory[]> =>
  (await getJson<{ memories: Memory[] }>("/v1/me/memories")).memories;

export async function forgetMemory(id: string): Promise<void> {
  try {
    await requestJson<void>("DELETE", `/v1/me/memories/${encodeURIComponent(id)}`);
  } catch (err) {
    if (!hasCode(err, "MEMORY_NOT_FOUND")) throw err;
  }
  forgetBriefs();
}

export async function forgetAllMemories(): Promise<void> {
  await requestJson<void>("DELETE", "/v1/me/memories", undefined, undefined, EXPORT_TIMEOUT_MS);
  forgetBriefs();
}

export interface EmailAlerts {
  email: boolean;
  // Whether this Matchi sends any email alerts at all.
  isSending: boolean;
}

export const emailAlerts = (): Promise<EmailAlerts> => getJson<EmailAlerts>("/v1/me/alerts");

export const setEmailAlerts = (email: boolean): Promise<EmailAlerts> =>
  requestJson<EmailAlerts>("PUT", "/v1/me/alerts", { email });

export interface DoorMessage {
  from: string;
  subject: string;
  text: string;
  links: string[];
  receivedAt: string;
}

// The private address where listing sites send a person their new-listing emails.
export interface MailDoor {
  address: string | null;
  messages: DoorMessage[];
  read: { site: string; homes: number; receivedAt: string }[];
}

const MAIL_DOOR = "/v1/me/maildoor";

// Null where the mail door is off: the API then has no such path, and says so without a code.
export async function mailDoor(): Promise<MailDoor | null> {
  try {
    return await getJson<MailDoor>(MAIL_DOOR);
  } catch (err) {
    if (hasCode(err, "UNKNOWN_ERROR") && (err as Error).message.endsWith("404")) return null;
    throw err;
  }
}

// Also replaces the address there is.
export const openMailDoor = (): Promise<MailDoor> => postJson<MailDoor>(MAIL_DOOR, {});

export const closeMailDoor = (): Promise<void> => requestJson<void>("DELETE", MAIL_DOOR);

export async function downloadExport(): Promise<void> {
  const data = await requestJson<unknown>(
    "GET",
    "/v1/me/export",
    undefined,
    undefined,
    EXPORT_TIMEOUT_MS,
  );
  const file = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "matchi-export.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// One for the page: a channel never hears its own message, but a second one here would.
let otherTabs: BroadcastChannel | null = null;

async function stopAlertsHere(): Promise<void> {
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    await (await worker?.pushManager?.getSubscription())?.unsubscribe();
  } catch {
    // Without this, alerts would still only say that a home came up.
  }
}

// Loads a new page, so nothing of the account stays in memory either.
async function leave(why: "signed-out" | "deleted"): Promise<void> {
  await stopAlertsHere();
  forgetEverything();
  otherTabs?.postMessage(why);
  window.location.replace(`/sign-in?after=${why}`);
}

// Another tab still holds the account on screen and in memory until it loads again.
export function onLeftElsewhere(): () => void {
  if (typeof BroadcastChannel !== "function") return () => {};
  const channel = new BroadcastChannel("matchi-account");
  channel.onmessage = () => {
    forgetEverything();
    window.location.replace("/sign-in?after=signed-out");
  };
  otherTabs = channel;
  return () => {
    channel.close();
    if (otherTabs === channel) otherTabs = null;
  };
}

const endSession = (): Promise<unknown> => postJson("/v1/auth/sign-out", {});

export async function signOut(): Promise<void> {
  await endSession();
  await leave("signed-out");
}

export const signOutElsewhere = (): Promise<unknown> =>
  postJson("/v1/auth/revoke-other-sessions", {});

export async function deleteAccount(): Promise<void> {
  await requestJson<void>("DELETE", "/v1/me");
  // The session went with the account. This only clears its cookie.
  await endSession().catch(() => undefined);
  await leave("deleted");
}
