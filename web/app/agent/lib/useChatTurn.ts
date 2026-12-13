"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { engineEntry, entryFromEvent, stepLabel } from "./trace";
import type { AgentStore } from "./agentState";
import { streamTurn, turnIdFor, type SentTurn } from "./client";
import type { AgentStreamEvent } from "./types";
import type { ToastOptions } from "./useToasts";

const BUSY_RETRY_MS = 1500;

type AttemptOutcome = "done" | "busy" | "outdated";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface ChatTurnDeps {
  store: AgentStore;
  notify: (text: string, options?: ToastOptions) => void;
  forkFromBrief: () => Promise<void>;
}

interface StreamSink {
  dispatch: AgentStore["dispatch"];
  notify: ChatTurnDeps["notify"];
  setStep: (step: string | null) => void;
}

type ErrorEvent = Extract<AgentStreamEvent, { type: "error" }>;

function applyErrorEvent(event: ErrorEvent, { dispatch, notify }: StreamSink): void {
  if (event.code === "SESSION_SAVE_FAILED") {
    notify("Saving that turn failed; the next message may not see it.", { tone: "error" });
    return;
  }
  dispatch({ type: "chatFailed", code: event.code, message: event.message });
}

function applyStreamEvent(event: AgentStreamEvent, sink: StreamSink): void {
  switch (event.type) {
    case "text":
      sink.dispatch({ type: "assistantDelta", delta: event.delta });
      break;
    case "tool_call":
      sink.setStep(stepLabel(event.name, event.input));
      break;
    case "state":
      sink.dispatch({ type: "viewChanged", view: event.state });
      sink.setStep(stepLabel("grounding"));
      break;
    case "grounding":
      sink.dispatch({
        type: "groundingChecked",
        grounding: { pass: event.pass, failures: event.failures },
      });
      break;
    case "error":
      applyErrorEvent(event, sink);
      break;
  }
}

async function streamAttempt(
  sink: StreamSink,
  sessionId: string,
  turn: SentTurn,
  signal: AbortSignal,
  retryOnBusy: boolean,
): Promise<AttemptOutcome> {
  let sawEvent = false;
  let replyChars = 0;

  for await (const event of streamTurn(sessionId, turn.message, turn.turnId, signal)) {
    sawEvent = true;
    if (event.type === "error" && event.code === "SESSION_BUSY" && retryOnBusy) return "busy";
    if (event.type === "error" && event.code === "SESSION_OUTDATED") return "outdated";

    if (event.type === "text") replyChars += event.delta.length;
    applyStreamEvent(event, sink);

    const entry = entryFromEvent(event);
    if (entry) sink.dispatch({ type: "traceLogged", entry });
    if (event.type === "done") {
      sink.dispatch({ type: "turnDone" });
      sink.dispatch({
        type: "traceLogged",
        entry: engineEntry(`assistant reply: ${replyChars} characters`),
      });
    }
  }
  if (!sawEvent && !signal.aborted)
    sink.dispatch({ type: "chatFailed", code: "STREAM_INTERRUPTED" });
  return "done";
}

export function useChatTurn({ store, notify, forkFromBrief }: ChatTurnDeps) {
  const { dispatch, getState } = store;
  const [streaming, setStreaming] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const lastTurn = useRef<SentTurn | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const attempt = useCallback(
    (sessionId: string, turn: SentTurn, signal: AbortSignal, retryOnBusy: boolean) =>
      streamAttempt({ dispatch, notify, setStep }, sessionId, turn, signal, retryOnBusy),
    [dispatch, notify],
  );

  const runTurn = useCallback(
    async (turn: SentTurn, echo: boolean) => {
      const sessionId = getState().sessionId;
      if (!sessionId) return;
      lastTurn.current = turn;
      setStreaming(true);
      dispatch({ type: "turnStarted", echo: echo ? turn.message : undefined });

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        let outcome = await attempt(sessionId, turn, controller.signal, true);
        if (outcome === "busy") {
          await delay(BUSY_RETRY_MS);
          outcome = await attempt(sessionId, turn, controller.signal, false);
        }
        if (outcome === "outdated") {
          lastTurn.current = null;
          await forkFromBrief();
        }
      } finally {
        setStreaming(false);
        setStep(null);
        abortRef.current = null;
      }
    },
    [getState, dispatch, attempt, forkFromBrief],
  );

  const sendMessage = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (message === "" || streaming) return;
      await runTurn(turnIdFor(lastTurn.current, message, false), true);
    },
    [streaming, runTurn],
  );

  const resend = useCallback(async () => {
    const message = lastTurn.current?.message;
    if (!message || streaming) return;
    await runTurn(turnIdFor(lastTurn.current, message, true), false);
  }, [streaming, runTurn]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { streaming, step, sendMessage, resend, stop };
}

export type ChatTurn = ReturnType<typeof useChatTurn>;
