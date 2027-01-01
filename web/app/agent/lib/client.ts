import type {
  DoorsView,
  FactKey,
  HomeCard,
  HomeDetail,
  HomeRanked,
  HomeSort,
  HomesUpdates,
  InquiriesView,
  InquiryView,
  LookView,
  ReadRoom,
  RejectReason,
  SavedHomesView,
  ScreenshotReading,
  SessionOutcomeRequest,
  SessionOutcomeView,
  StylePicture,
} from "@tokyo/shared";
import { ApiClientError, apiBaseUrl, credentialsFor, requestJson } from "../../../lib/api";
import { SseParser } from "./sse";
import type { AddedRank } from "./useExtension";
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

const TURN_PATH = "/v1/agent/turn";
const STREAM_INACTIVITY_MS = 45_000;
// A model reads the picture, and is asked twice when its first answer doesn't fit.
const SCREENSHOT_TIMEOUT_MS = 100_000;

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

export type HomeEvidence =
  | { kind: "choose"; houseId: string; over?: string[] }
  | { kind: "reject"; houseId: string; over?: string[]; reason?: RejectReason }
  // 0 takes back what they said of the word.
  | { kind: "word"; word: string; sign: 1 | -1 | 0 }
  // Pictures by the ids the page was given: those picked, and every other one that was shown.
  | { kind: "style"; chosen: string[]; over: string[] };

export interface HomeListPage {
  rows: HomeRanked[];
  cards: Record<string, HomeCard>;
  total: number;
  silent: Partial<Record<FactKey, number>>;
  next: number | null;
}

export interface HomeListQuery {
  sort: HomeSort;
  only: readonly (FactKey | "confirmed_today")[];
  from: number;
  kind?: "houses" | "share_houses" | undefined;
}

export interface ShownHome {
  houseId: string;
  roomId: string;
}

export interface UpdatesQuery {
  cursor: string;
  // When the list on the page was made.
  since: string;
  shown: readonly ShownHome[];
  total: number;
}

export type HomeReport = "there" | "gone" | "price";

// Homes the person's own browser read. The API checks every row again.
export interface AddedHomes {
  via: "paste" | "extension" | "photo";
  sourceUrl: string | null;
  seenAt: string;
  rooms: ReadRoom[];
}

const homesPath = (id: string) => `/v1/agent/session/${encodeURIComponent(id)}/homes`;

export const homesApi = {
  addEvidence: (id: string, item: HomeEvidence) =>
    send<ViewResponse>("POST", `${homesPath(id)}/evidence`, item),
  list: (id: string, { sort, only, from, kind }: HomeListQuery) =>
    send<HomeListPage>(
      "GET",
      `${homesPath(id)}/list?${new URLSearchParams({ sort, only: only.join(","), from: String(from), ...(kind && { kind }) })}`,
    ),
  stylePictures: (id: string) =>
    send<{ pictures: StylePicture[] }>("GET", `${homesPath(id)}/style`),
  rerank: (id: string) => send<ViewResponse>("POST", `${homesPath(id)}/rerank`),
  look: (id: string, more: boolean) => send<LookView>("POST", `${homesPath(id)}/look`, { more }),
  // Nothing when nothing changed.
  updates: (id: string, { cursor, since, shown, total }: UpdatesQuery) =>
    send<HomesUpdates | undefined>(
      "GET",
      `${homesPath(id)}/updates?${new URLSearchParams({
        cursor,
        since,
        shown: shown.map((home) => `${home.houseId}~${home.roomId}`).join(","),
        total: String(total),
      })}`,
    ),
  report: (id: string, { houseId, roomId }: ShownHome, what: HomeReport) =>
    send<ViewResponse>("POST", `${homesPath(id)}/${encodeURIComponent(houseId)}/report`, {
      what,
      roomId,
    }),
  detail: (id: string, houseId: string) =>
    send<HomeDetail>("GET", `${homesPath(id)}/${encodeURIComponent(houseId)}`),
  doors: (id: string) => send<DoorsView>("GET", `${homesPath(id)}/doors`),
  addHomes: (id: string, homes: AddedHomes) =>
    send<
      ViewResponse & {
        leftOut: { why: string; text: string }[];
        ranks?: AddedRank[];
        homes?: { url: string; id: string }[];
      }
    >("POST", `${homesPath(id)}/added`, homes),
  // The cuttings of one home's photos, as base64 JPEG.
  addPhotos: (id: string, homeId: string, crops: readonly string[]) =>
    send<({ state: "looked"; inside: number } & ViewResponse) | { state: "unavailable" }>(
      "POST",
      `${homesPath(id)}/added/photos`,
      { homeId, crops },
    ),
  readScreenshot: (id: string, image: string) =>
    requestJson<ScreenshotReading>(
      "POST",
      `${homesPath(id)}/added/read`,
      { image },
      AGENT_ERROR_MESSAGES,
      SCREENSHOT_TIMEOUT_MS,
    ),
};

export type Upload =
  // Kept in the account, and read a little later.
  | { uploadId: string; state: "pending" | "ready" | "failed"; message?: string }
  // Read at once and not kept.
  | { uploadId: null; state: "ready"; view: AgentStateView };

const uploadPath = (uploadId: string) => `/v1/taste/uploads/${encodeURIComponent(uploadId)}`;

export const tasteApi = {
  upload: (sessionId: string, image: string) =>
    send<Upload>("POST", "/v1/taste/uploads", { sessionId, image }),
  uploadState: (uploadId: string) => send<Upload>("GET", uploadPath(uploadId)),
  deleteUpload: (uploadId: string) => send<void>("DELETE", uploadPath(uploadId)),
};

export const savedApi = {
  ofConversation: (id: string) => send<SavedHomesView>("GET", `${homesPath(id)}/saved`),
  ofAccount: () => send<SavedHomesView>("GET", "/v1/me/saved"),
  stopWatch: (id: string, watchId: string) =>
    send<unknown>("DELETE", `${homesPath(id)}/watches/by-id/${encodeURIComponent(watchId)}`),
};

const INQUIRIES = "/v1/me/inquiries";
const inquiryPath = (id: string) => `${INQUIRIES}/${encodeURIComponent(id)}`;

export const inquiriesApi = {
  list: () => send<InquiriesView>("GET", INQUIRIES),
  ofHome: (houseId: string) =>
    send<InquiriesView>("GET", `${INQUIRIES}?${new URLSearchParams({ houseId })}`),
  // Answers with the one this home already has, if any.
  write: (sessionId: string, houseId: string, language: "ja" | "en") =>
    send<InquiryView>("POST", INQUIRIES, { sessionId, houseId, language }),
  get: (id: string) => send<InquiryView>("GET", inquiryPath(id)),
  // Also takes an approval back, even with the same words.
  change: (id: string, words: { subject: string; body: string }) =>
    send<InquiryView>("PUT", inquiryPath(id), words),
  discard: (id: string) => send<void>("DELETE", inquiryPath(id)),
  approve: ({ id, fingerprint }: InquiryView) =>
    send<InquiryView>("POST", `${inquiryPath(id)}/approve`, { fingerprint }),
};

interface EvidenceResponse extends ViewResponse {
  results: ObserveResult[];
}

const PICTURE_ID = /^(photo|home|ref):/;

// A browser may only send a home or a picture by its id. The API looks up the numbers itself.
export function homeEvidenceFrom(item: Evidence): HomeEvidence | null {
  switch (item.type) {
    case "choose_home":
      return { kind: "choose", houseId: item.chosen.house, over: item.over.map((h) => h.house) };
    case "reject_home":
      return {
        kind: "reject",
        houseId: item.home.house,
        over: item.set.map((h) => h.house),
        reason: item.reason,
      };
    case "style_word":
      return { kind: "word", word: item.word, sign: item.sign };
    case "pick_style": {
      const [chosen, over] = [item.chosen, item.rejected].map((shown) =>
        shown.map(({ photo }) => photo),
      ) as [string[], string[]];
      // A picture somebody added has no such id.
      return [...chosen, ...over].every((id) => PICTURE_ID.test(id))
        ? { kind: "style", chosen, over }
        : null;
    }
    default:
      return null;
  }
}

const photosGone = (): ObserveResult => ({
  ok: false,
  error: { code: "invalid_evidence", message: "Those photos can’t be put back." },
});

async function addOneByOne(id: string, items: Evidence[]): Promise<EvidenceResponse> {
  const results: ObserveResult[] = [];
  let view: AgentStateView | null = null;
  for (const item of items) {
    const byId = homeEvidenceFrom(item);
    if (byId) {
      try {
        view = (await homesApi.addEvidence(id, byId)).view;
      } catch (err) {
        if (!(err instanceof ApiClientError && err.code === "PICTURE_NOT_FOUND")) throw err;
        results.push(photosGone());
        continue;
      }
      const added = view.evidence.at(-1);
      results.push({ ok: true, id: added?.id ?? "", predictive: 1, surprising: false });
    } else if (item.type === "pick_style") {
      results.push(photosGone());
    } else {
      const added = await postEvidence(id, [item]);
      view = added.view;
      results.push(...added.results);
    }
  }
  return { results, view: view ?? (await agentApi.getSession(id)).view };
}

const postEvidence = (id: string, items: Evidence[]) =>
  send<EvidenceResponse>("POST", `/v1/agent/session/${encodeURIComponent(id)}/evidence`, { items });

const HOME_TYPES = new Set<Evidence["type"]>([
  "choose_home",
  "reject_home",
  "style_word",
  "pick_style",
]);

export const agentApi = {
  createSession: () => send<SessionResponse>("POST", "/v1/agent/session", {}),
  forkSession: (fromId: string) => send<SessionResponse>("POST", "/v1/agent/session", { fromId }),
  getSession: (id: string) =>
    send<SessionStateResponse>("GET", `/v1/agent/session/${encodeURIComponent(id)}`),
  deleteSession: (id: string) =>
    send<void>("DELETE", `/v1/agent/sessions/${encodeURIComponent(id)}`),
  putProfile: (id: string, profile: Profile) =>
    send<{ result: ProfileResult; view: AgentStateView }>(
      "PUT",
      `/v1/agent/session/${encodeURIComponent(id)}/profile`,
      profile,
    ),
  addEvidence: (id: string, items: Evidence[]) =>
    items.some((item) => HOME_TYPES.has(item.type))
      ? addOneByOne(id, items)
      : postEvidence(id, items),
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
    send<{ result: WhyNot; name?: string; view?: AgentStateView }>(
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
  areaProfile: (localityId: string) =>
    send<AreaProfile>("GET", `/v1/agent/areas/${encodeURIComponent(localityId)}/profile`),
  outcome: (id: string) =>
    send<SessionOutcomeView>("GET", `/v1/agent/session/${encodeURIComponent(id)}/outcome`),
  putOutcome: (id: string, outcome: SessionOutcomeRequest) =>
    send<{ stored: boolean }>(
      "PUT",
      `/v1/agent/session/${encodeURIComponent(id)}/outcome`,
      outcome,
    ),
  relax: (id: string) =>
    send<{ result: RelaxOption[]; view?: AgentStateView }>(
      "POST",
      `/v1/agent/session/${encodeURIComponent(id)}/relax`,
      {},
    ),
};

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

export interface SentTurn {
  message: string;
  turnId: string;
}

function newTurnId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function turnIdFor(last: SentTurn | null, message: string, resend: boolean): SentTurn {
  if (resend && last && last.message === message) return last;
  return { message, turnId: newTurnId() };
}

async function errorEventFrom(response: Response): Promise<AgentStreamEvent> {
  const fallbackMessage = `Chat is not available (status ${response.status}).`;
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    return {
      type: "error",
      message: body.error?.message || fallbackMessage,
      code: body.error?.code,
    };
  } catch {
    return { type: "error", message: fallbackMessage, code: undefined };
  }
}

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
      response = await fetch(`${apiBaseUrl()}${TURN_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ sessionId, message, turnId }),
        credentials: credentialsFor(TURN_PATH),
        signal: guard.signal,
      });
    } catch {
      if (signal?.aborted) return;
      const stalled = guard.signal.aborted;
      yield {
        type: "error",
        message: stalled ? "Matchi Agent stopped responding." : "Could not reach the API.",
        code: stalled ? "STREAM_INTERRUPTED" : "NETWORK_ERROR",
      };
      return;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !response.body || !contentType.includes("text/event-stream")) {
      yield await errorEventFrom(response);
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
      yield {
        type: "error",
        message: "The chat stream was interrupted.",
        code: "STREAM_INTERRUPTED",
      };
    } finally {
      reader.releaseLock();
    }
  } finally {
    guard.stop();
  }
}
