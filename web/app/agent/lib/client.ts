import { apiBaseUrl, requestJson } from "../../../lib/api";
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

const STREAM_INACTIVITY_MS = 45_000;

const AGENT_ERROR_MESSAGES = {
  timeout: "The API took too long to respond.",
  network:
    "Could not reach the API. Check that the API server is running (and that CORS allows this method).",
};

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return requestJson<T>(method, path, body, AGENT_ERROR_MESSAGES);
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

export const agentApi = {
  createSession: () => send<SessionResponse>("POST", "/v1/agent/session", {}),
  /** A copy of the session's profile and evidence with no turns; the original is never touched. */
  forkSession: (fromId: string) => send<SessionResponse>("POST", "/v1/agent/session", { fromId }),
  getSession: (id: string) =>
    send<SessionStateResponse>("GET", `/v1/agent/session/${encodeURIComponent(id)}`),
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
  setEvidenceStrength: (id: string, evidenceId: string, strength: Strength) =>
    send<{ result: ObserveResult; view: AgentStateView }>(
      "PUT",
      `/v1/agent/session/${encodeURIComponent(id)}/evidence/${encodeURIComponent(evidenceId)}`,
      { strength },
    ),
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

/** A resend of the same text keeps its turn id, so the server replays the stored reply. */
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

/** Failures (bad status, no body, dropped or stalled connection) are yielded as `error` events. */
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
        // The default message stands.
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
