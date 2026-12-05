import { ApiClientError } from "../../../lib/api";
import { SseParser } from "./sse";
import type {
  AgentStateView,
  AgentStreamEvent,
  AreaProfile,
  Comparison,
  Evidence,
  ObserveResult,
  Profile,
  ProfileResult,
  RelaxOption,
  Strength,
  WhyNot,
} from "./types";

// Same base URL rule as web/lib/api.ts (NEXT_PUBLIC_API_BASE_URL, local default).
const DEFAULT_API_BASE_URL = "http://localhost:4000";
const REQUEST_TIMEOUT_MS = 30_000;
/** A turn that sends nothing for this long is treated as dead. */
const STREAM_INACTIVITY_MS = 45_000;

function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? DEFAULT_API_BASE_URL;
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new ApiClientError("TIMEOUT", "The API took too long to respond.");
    }
    throw new ApiClientError(
      "NETWORK_ERROR",
      "Could not reach the API. Check that the API server is running (and that CORS allows this method).",
    );
  }
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    parsed = undefined;
  }
  if (!response.ok) {
    const err = (parsed as { error?: { code?: unknown; message?: unknown; details?: unknown } } | undefined)
      ?.error;
    if (err && typeof err.code === "string" && typeof err.message === "string") {
      throw new ApiClientError(err.code, err.message, err.details);
    }
    throw new ApiClientError("UNKNOWN_ERROR", `Request failed with status ${response.status}`);
  }
  return parsed as T;
}

export interface SessionResponse {
  sessionId: string;
  view: AgentStateView;
}
export interface ViewResponse {
  view: AgentStateView;
}
export interface StoredTurn {
  role: "user" | "assistant";
  content: string;
}
export interface SessionStateResponse extends ViewResponse {
  turns: StoredTurn[];
}

/**
 * The direct (engine-only) routes, as fixed in the P3/P5 briefs. The bodies of
 * why-not, compare and relax are not specified beyond their inputs; they are
 * assumed to be `{ result, view? }` like the profile route.
 */
export const agentApi = {
  createSession: () => send<SessionResponse>("POST", "/v1/agent/session", {}),
  /** A copy of the session's profile and evidence with no turns; the original is never touched. */
  forkSession: (fromId: string) => send<SessionResponse>("POST", "/v1/agent/session", { fromId }),
  getSession: (id: string) =>
    send<SessionStateResponse>("GET", `/v1/agent/session/${encodeURIComponent(id)}`),
  /** H17: removes the session, its outcome and its events from the server; 204, and again 204 if it was already gone. */
  deleteSession: (id: string) =>
    send<void>("DELETE", `/v1/agent/sessions/${encodeURIComponent(id)}`),
  putProfile: (id: string, profile: Profile) =>
    send<{ result: ProfileResult; view: AgentStateView }>(
      "PUT",
      `/v1/agent/session/${encodeURIComponent(id)}/profile`,
      profile,
    ),
  addEvidence: (id: string, items: Evidence[]) =>
    send<{ results: ObserveResult[]; view: AgentStateView }>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/evidence`,
      { items },
    ),
  removeEvidence: (id: string, evidenceId: string) =>
    send<ViewResponse>(
      "DELETE",
      `/v1/agent/evidence/${encodeURIComponent(evidenceId)}?sessionId=${encodeURIComponent(id)}`,
    ),
  /** UX11: the same evidence id re-observed at another strength. */
  setEvidenceStrength: (id: string, evidenceId: string, strength: Strength) =>
    send<{ result: ObserveResult; view: AgentStateView }>(
      "PUT",
      `/v1/agent/session/${encodeURIComponent(id)}/evidence/${encodeURIComponent(evidenceId)}`,
      { strength },
    ),
  /** R14: keep one of two conflicting statements; the other is removed. */
  resolveConflict: (id: string, keepId: string, dropId: string) =>
    send<ViewResponse>("POST", `/v1/agent/session/${encodeURIComponent(id)}/resolve-conflict`, {
      keepId,
      dropId,
    }),
  recommend: (id: string, k?: number) =>
    send<ViewResponse>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/recommend`,
      k === undefined ? {} : { k },
    ),
  whyNot: (id: string, localityId: string) =>
    send<{ result: WhyNot; view?: AgentStateView }>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/why-not`,
      { localityId },
    ),
  compare: (id: string, a: string, b: string) =>
    send<{ result: Comparison; view?: AgentStateView }>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/compare`,
      { a, b },
    ),
  /** Daily-life counts and census figures for one area; read-only, served from memory. */
  areaProfile: (localityId: string) =>
    send<AreaProfile>("GET", `/v1/agent/areas/${encodeURIComponent(localityId)}/profile`),
  /** R15: opt in (or out) of keeping this session's structured outcome to improve recommendations; never the chat. */
  putOutcome: (id: string, consent: boolean, finalPick?: string) =>
    send<{ stored: boolean }>("PUT", `/v1/agent/session/${encodeURIComponent(id)}/outcome`, {
      consent,
      ...(finalPick ? { finalPick } : {}),
    }),
  relax: (id: string) =>
    send<{ result: RelaxOption[]; view?: AgentStateView }>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/relax`,
      {},
    ),
};

/** Aborts the request when nothing has arrived for `ms`; `poke` restarts the clock. */
function inactivityGuard(parent: AbortSignal | undefined, ms: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  parent?.addEventListener("abort", () => controller.abort(), { once: true });
  const poke = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), ms);
  };
  return { signal: controller.signal, poke, stop: () => clearTimeout(timer) };
}

/** The last turn sent: a resend of the same text keeps its id so the server replays the stored reply (H11). */
export interface SentTurn {
  message: string;
  turnId: string;
}

/** crypto.randomUUID only exists on secure origins; plain-http dev and LAN hosts fall back to a v4 id. */
function newTurnId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function turnIdFor(last: SentTurn | null, message: string, resend: boolean): SentTurn {
  if (resend && last && last.message === message) return last;
  return { message, turnId: newTurnId() };
}

/**
 * POST /v1/agent/turn and yield the SSE events as they arrive. A non-2xx status,
 * a missing body, a dropped or stalled connection becomes a synthetic `error`
 * event so the caller has one path for "this turn did not complete".
 */
export async function* streamTurn(
  sessionId: string,
  message: string,
  turnId: string,
  signal?: AbortSignal,
): AsyncGenerator<AgentStreamEvent> {
  const guard = inactivityGuard(signal, STREAM_INACTIVITY_MS);
  guard.poke();
  try {
    let response: Response;
    try {
      response = await fetch(`${apiBaseUrl()}/v1/agent/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ sessionId, message, turnId }),
        signal: guard.signal,
      });
    } catch {
      if (signal?.aborted) return;
      const stalled = guard.signal.aborted;
      yield {
        type: "error",
        message: stalled ? "The guide stopped responding." : "Could not reach the API.",
        code: stalled ? "STREAM_INTERRUPTED" : "NETWORK_ERROR",
      };
      return;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !response.body || !contentType.includes("text/event-stream")) {
      let message = `Chat is not available (status ${response.status}).`;
      let code: string | undefined;
      try {
        const body = (await response.json()) as { error?: { code?: string; message?: string } };
        if (body.error?.message) message = body.error.message;
        code = body.error?.code;
      } catch {
        // keep the default message
      }
      yield { type: "error", message, code };
      return;
    }

    const parser = new SseParser();
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    try {
      for (;;) {
        guard.poke();
        const { value, done } = await reader.read();
        if (done) break;
        for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
      }
      for (const event of parser.push(decoder.decode())) yield event;
      for (const event of parser.flush()) yield event;
    } catch {
      if (signal?.aborted) return;
      yield { type: "error", message: "The chat stream was interrupted.", code: "STREAM_INTERRUPTED" };
    } finally {
      reader.releaseLock();
    }
  } finally {
    guard.stop();
  }
}
