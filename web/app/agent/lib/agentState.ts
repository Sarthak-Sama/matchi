import type { StoredTurn } from "./client";
import { describeChatError, type ChatErrorInfo } from "./errors";
import { makeNameOf, type NameOf } from "./evidence";
import { choicesFor, type QuickChoice } from "./reply";
import type { TraceEntry } from "./trace";
import type {
  AgentStateView,
  Comparison,
  LoggedEvidence,
  ProfileResult,
  RelaxOption,
  WhyNot,
} from "./types";

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Frozen with this reply so older cards never inherit a later shortlist. */
  choices?: QuickChoice[];
  grounding?: { pass: boolean; failures: { figure: string; context: string }[] };
}

export type Explanation =
  | { kind: "why_not"; result: WhyNot }
  | { kind: "compare"; result: Comparison }
  | { kind: "relax"; result: RelaxOption[] };

/** Everything on the page, in the order it happened. `seq` is also the message id. */
export type TimelineItem =
  | { kind: "message"; seq: number; message: ChatMessage }
  | { kind: "explanation"; seq: number; explanation: Explanation; names: NameOf }
  | { kind: "receipt"; seq: number; label: string };

type MessageItem = Extract<TimelineItem, { kind: "message" }>;

/** Unknown until the first turn; "off" when an error says chat cannot work (no key, daily limit). */
export type ChatStatus = "unknown" | "on" | "off";

export interface AgentState {
  sessionId: string | null;
  view: AgentStateView | null;
  timeline: TimelineItem[];
  nextSeq: number;
  /** The assistant message the current turn is writing into. */
  streamingMessageId: number | null;
  removed: LoggedEvidence[];
  explanation: Explanation | null;
  profileResult: ProfileResult | null;
  trace: TraceEntry[];
  chatStatus: ChatStatus;
  chatError: ChatErrorInfo | null;
}

export type AgentAction =
  | {
      type: "adopted";
      sessionId: string;
      view: AgentStateView;
      turns: StoredTurn[];
      trace: TraceEntry;
    }
  | { type: "viewChanged"; view: AgentStateView }
  | { type: "turnStarted"; echo?: string }
  | { type: "assistantDelta"; delta: string }
  | { type: "groundingChecked"; grounding: NonNullable<ChatMessage["grounding"]> }
  | { type: "turnDone" }
  | { type: "chatFailed"; code: string | undefined; message?: string }
  | { type: "chatReset" }
  | { type: "receiptAdded"; label: string }
  | { type: "explanationShown"; explanation: Explanation }
  | { type: "evidenceRemoved"; item: LoggedEvidence }
  | { type: "evidenceRestored"; id: string }
  | { type: "profileSaved"; result: ProfileResult }
  | { type: "traceLogged"; entry: TraceEntry };

/** Commands read the newest state through `getState`, which a closure over a render cannot. */
export interface AgentStore {
  dispatch(action: AgentAction): void;
  getState(): AgentState;
}

export const INITIAL_AGENT_STATE: AgentState = {
  sessionId: null,
  view: null,
  timeline: [],
  nextSeq: 1,
  streamingMessageId: null,
  removed: [],
  explanation: null,
  profileResult: null,
  trace: [],
  chatStatus: "unknown",
  chatError: null,
};

function appendItem(state: AgentState, make: (seq: number) => TimelineItem): AgentState {
  return {
    ...state,
    timeline: [...state.timeline, make(state.nextSeq)],
    nextSeq: state.nextSeq + 1,
  };
}

function messageItem(seq: number, role: ChatMessage["role"], text: string): MessageItem {
  return { kind: "message", seq, message: { id: seq, role, text } };
}

function patchMessage(
  state: AgentState,
  id: number | null,
  change: (message: ChatMessage) => ChatMessage,
): AgentState {
  if (id === null) return state;
  const timeline = state.timeline.map((item) =>
    item.kind === "message" && item.message.id === id
      ? { ...item, message: change(item.message) }
      : item,
  );
  return { ...state, timeline };
}

function adopt(action: Extract<AgentAction, { type: "adopted" }>): AgentState {
  const lastTurn = action.turns.length - 1;
  const timeline = action.turns.map((turn, i): MessageItem => {
    const item = messageItem(i + 1, turn.role, turn.content);
    if (turn.role !== "assistant" || i !== lastTurn) return item;
    return { ...item, message: { ...item.message, choices: choicesFor(action.view) } };
  });
  return {
    ...INITIAL_AGENT_STATE,
    sessionId: action.sessionId,
    view: action.view,
    timeline,
    nextSeq: timeline.length + 1,
    trace: [action.trace],
  };
}

export function agentReducer(state: AgentState, action: AgentAction): AgentState {
  switch (action.type) {
    case "adopted":
      return adopt(action);
    case "viewChanged":
      return { ...state, view: action.view };
    case "turnStarted": {
      const started = { ...state, streamingMessageId: null, chatError: null };
      const echo = action.echo;
      return echo === undefined
        ? started
        : appendItem(started, (seq) => messageItem(seq, "user", echo));
    }
    case "assistantDelta": {
      if (state.streamingMessageId !== null) {
        return patchMessage(state, state.streamingMessageId, (m) => ({
          ...m,
          text: m.text + action.delta,
        }));
      }
      const id = state.nextSeq;
      return {
        ...appendItem(state, (seq) => messageItem(seq, "assistant", action.delta)),
        streamingMessageId: id,
      };
    }
    case "groundingChecked":
      return patchMessage(state, state.streamingMessageId, (m) => ({
        ...m,
        grounding: action.grounding,
      }));
    case "turnDone": {
      const choices = choicesFor(state.view);
      const done = patchMessage(state, state.streamingMessageId, (m) => ({ ...m, choices }));
      return state.chatError === null ? { ...done, chatStatus: "on" } : done;
    }
    case "chatFailed": {
      const chatError = describeChatError(action.code, action.message);
      return { ...state, chatError, chatStatus: chatError.disablesChat ? "off" : state.chatStatus };
    }
    case "chatReset":
      return { ...state, chatStatus: "unknown", chatError: null };
    case "receiptAdded":
      return appendItem(state, (seq) => ({ kind: "receipt", seq, label: action.label }));
    case "explanationShown": {
      const names = makeNameOf(state.view?.recommendation?.shortlist ?? []);
      const shown = appendItem(state, (seq) => ({
        kind: "explanation",
        seq,
        explanation: action.explanation,
        names,
      }));
      return { ...shown, explanation: action.explanation };
    }
    case "evidenceRemoved":
      return {
        ...state,
        removed: [...state.removed.filter((x) => x.id !== action.item.id), action.item],
      };
    case "evidenceRestored":
      return { ...state, removed: state.removed.filter((x) => x.id !== action.id) };
    case "profileSaved":
      return { ...state, profileResult: action.result };
    case "traceLogged":
      return { ...state, trace: [...state.trace, action.entry] };
  }
}
