"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApiClientError } from "../../../lib/api";
import {
  INITIAL_AGENT_STATE,
  agentReducer,
  type AgentAction,
  type AgentStore,
  type Explanation,
} from "./agentState";
import { agentApi, type StoredTurn } from "./client";
import { OUTDATED_NOTICE, messageOf } from "./errors";
import {
  dislikeArea,
  hideArea,
  likeArea,
  reasonEvidence,
  withoutId,
  type FeedbackKind,
  type Reason,
} from "./evidence";
import {
  forgetBrief,
  readBrief,
  rememberSession,
  savedSessionId,
  writeBrief,
  type StoredBrief,
} from "./storage";
import { track } from "./telemetry";
import { engineEntry, type TraceEntry } from "./trace";
import type {
  AgentStateView,
  Evidence,
  LoggedEvidence,
  Profile,
  ShortlistItem,
  Strength,
} from "./types";
import { useCardPrefs } from "./useCardPrefs";
import { useChatTurn } from "./useChatTurn";
import type { ToastOptions } from "./useToasts";

export type {
  ChatMessage,
  ChatStatus,
  Explanation,
  TimelineItem,
} from "./agentState";

const LOST_NOTICE =
  "That chat was from an older version and could not be restored, so I started a new one. Send your message again.";

function storedBrief(sessionId: string | null): StoredBrief | null {
  return sessionId ? readBrief(sessionId) : null;
}

function forkNotice(old: StoredBrief | null, rejected: number): string {
  if (!old) return LOST_NOTICE;
  if (rejected === 0) return OUTDATED_NOTICE;
  return `${OUTDATED_NOTICE} ${rejected} item${rejected === 1 ? "" : "s"} could not be carried over.`;
}

type Notify = (text: string, options?: ToastOptions) => void;

function useAgentStore() {
  const [state, setState] = useState(INITIAL_AGENT_STATE);
  const latest = useRef(state);
  const store = useMemo<AgentStore>(
    () => ({
      dispatch(action: AgentAction) {
        latest.current = agentReducer(latest.current, action);
        setState(latest.current);
      },
      getState: () => latest.current,
    }),
    [],
  );
  return { state, store };
}

export function useAgent(notify: Notify) {
  const { state, store } = useAgentStore();
  const { dispatch, getState } = store;
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const { hiddenIds, pinned, hide, togglePin } = useCardPrefs(state.sessionId);

  const messages = useMemo(
    () => state.timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])),
    [state.timeline],
  );

  useEffect(() => {
    if (!state.sessionId || !state.view) return;
    writeBrief(state.sessionId, { profile: state.view.profile ?? null, evidence: state.view.evidence });
  }, [state.sessionId, state.view]);

  const log = useCallback((entry: TraceEntry) => dispatch({ type: "traceLogged", entry }), [dispatch]);

  const applyView = useCallback(
    (view: AgentStateView) => dispatch({ type: "viewChanged", view }),
    [dispatch],
  );

  const addReceipt = useCallback(
    (label: string) => dispatch({ type: "receiptAdded", label }),
    [dispatch],
  );

  const adopt = useCallback(
    (sessionId: string, view: AgentStateView, turns: StoredTurn[]) => {
      const summary = turns.length > 0 ? "session resumed" : "session created";
      dispatch({ type: "adopted", sessionId, view, turns, trace: engineEntry(summary, { sessionId }) });
      rememberSession(sessionId);
    },
    [dispatch],
  );

  /** The server can no longer read this session, so start a new one seeded from the brief the page last showed. */
  const forkFromBrief = useCallback(async () => {
    const { sessionId, view } = getState();
    const oldId = sessionId ?? savedSessionId();
    const old = view ? { profile: view.profile ?? null, evidence: view.evidence } : storedBrief(oldId);
    try {
      const created = await agentApi.createSession();
      let next = created.view;
      let rejected = 0;
      if (old?.profile) next = (await agentApi.putProfile(created.sessionId, old.profile)).view;
      if (old?.evidence.length) {
        // Each item keeps its own source: a text-sourced item replayed as a tap would be overweighted.
        const added = await agentApi.addEvidence(created.sessionId, old.evidence.map(withoutId));
        next = added.view;
        rejected = added.results.filter((r) => !r.ok).length;
      }
      adopt(created.sessionId, next, []);
      if (oldId && oldId !== created.sessionId) forgetBrief(oldId);
      notify(forkNotice(old, rejected));
    } catch (err) {
      notify(messageOf(err), { tone: "error" });
    }
  }, [getState, adopt, notify]);

  const chat = useChatTurn({ store, notify, forkFromBrief });

  const startSession = useCallback(async () => {
    setSessionError(null);
    setBusy(true);
    try {
      const res = await agentApi.createSession();
      adopt(res.sessionId, res.view, []);
    } catch (err) {
      setSessionError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }, [adopt]);

  /** Opens the remembered session (or a shared one); a new one is created only when it is gone. */
  const resumeSession = useCallback(async () => {
    const saved = savedSessionId();
    if (!saved) return startSession();
    setSessionError(null);
    setBusy(true);
    let gone = false;
    let outdated = false;
    try {
      const res = await agentApi.getSession(saved);
      adopt(saved, res.view, res.turns);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SESSION_NOT_FOUND") gone = true;
      else if (err instanceof ApiClientError && err.code === "SESSION_OUTDATED") outdated = true;
      else setSessionError(messageOf(err));
    } finally {
      setBusy(false);
    }
    if (gone) await startSession();
    if (outdated) await forkFromBrief();
  }, [adopt, startSession, forkFromBrief]);

  useEffect(() => {
    // Strict Mode runs effects twice in development; one session is enough.
    if (started.current) return;
    started.current = true;
    void resumeSession();
  }, [resumeSession]);

  /** Runs one engine call; errors become a toast and a red trace line. */
  const run = useCallback(
    async <T>(label: string, fn: (sessionId: string) => Promise<T>): Promise<T | null> => {
      const sessionId = getState().sessionId;
      if (!sessionId) {
        notify("No session yet.", { tone: "error" });
        return null;
      }
      setBusy(true);
      try {
        return await fn(sessionId);
      } catch (err) {
        if (err instanceof ApiClientError && err.code === "SESSION_OUTDATED") {
          await forkFromBrief();
          return null;
        }
        const message = messageOf(err);
        log(engineEntry(`${label} failed: ${message}`, undefined, "bad"));
        notify(`${label} failed: ${message}`, { tone: "error" });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [getState, log, notify, forkFromBrief],
  );

  const saveProfile = useCallback(
    async (profile: Profile) => {
      const res = await run("Set profile", (id) => agentApi.putProfile(id, profile));
      if (!res) return null;
      applyView(res.view);
      dispatch({ type: "profileSaved", result: res.result });
      log(engineEntry(`profile set: ${res.result.feasibleCount} feasible areas`, res.result));
      return res;
    },
    [run, applyView, dispatch, log],
  );

  /** True when the engine accepted every item. */
  const addEvidence = useCallback(
    async (items: Evidence[]): Promise<boolean> => {
      const res = await run("Add evidence", (id) => agentApi.addEvidence(id, items));
      if (!res) return false;
      applyView(res.view);
      res.results.forEach((r, i) => {
        const quote = items[i]?.quote ?? items[i]?.type ?? "evidence";
        if (!r.ok) {
          notify(`Not accepted (“${quote}”): ${r.error.message}`, { tone: "error" });
          log(engineEntry(`observe rejected: ${r.error.code}`, r.error, "bad"));
          return;
        }
        log(engineEntry(`observe ${items[i]?.type ?? ""} accepted`, r, r.surprising ? "bad" : "ok"));
        if (r.surprising) {
          const conflict = r.conflictsWith ? ` (conflicts with ${r.conflictsWith})` : "";
          notify(`Surprising: “${quote}” cuts against the current picture${conflict}.`, { tone: "error" });
        }
      });
      return res.results.every((r) => r.ok);
    },
    [run, applyView, log, notify],
  );

  const putBack = useCallback(
    async (item: LoggedEvidence) => {
      dispatch({ type: "evidenceRestored", id: item.id });
      const accepted = await addEvidence([withoutId(item)]);
      // If the engine refused it, keep it available to try again.
      if (!accepted) dispatch({ type: "evidenceRemoved", item });
    },
    [dispatch, addEvidence],
  );

  const notifyRemoved = useCallback(
    (item: LoggedEvidence) => notify("Removed from your brief.", { undo: () => void putBack(item) }),
    [notify, putBack],
  );

  const removeEvidence = useCallback(
    async (item: LoggedEvidence) => {
      const res = await run("Remove evidence", (id) => agentApi.removeEvidence(id, item.id));
      if (!res) return;
      applyView(res.view);
      dispatch({ type: "evidenceRemoved", item });
      if (item.type === "dislike_area") hide(item.area, false);
      log(engineEntry(`evidence removed: ${item.quote ?? item.type}`, item));
      notifyRemoved(item);
    },
    [run, applyView, dispatch, hide, log, notifyRemoved],
  );

  const unhide = useCallback((id: string) => hide(id, false), [hide]);

  const giveFeedback = useCallback(
    async (item: ShortlistItem, kind: FeedbackKind, reason?: Reason) => {
      if (kind === "pin") togglePin(item);
      else if (kind === "like") await addEvidence([likeArea(item)]);
      else if (kind === "hide") {
        hide(item.localityId, true);
        await addEvidence([hideArea(item)]);
      } else await addEvidence(reason ? [dislikeArea(item), reasonEvidence(reason)] : [dislikeArea(item)]);
    },
    [hide, togglePin, addEvidence],
  );

  const setEvidenceStrength = useCallback(
    async (evidenceId: string, strength: Strength) => {
      const res = await run("Change strength", (id) =>
        agentApi.setEvidenceStrength(id, evidenceId, strength),
      );
      if (!res) return;
      applyView(res.view);
      if (!res.result.ok) notify(`Not changed: ${res.result.error.message}`, { tone: "error" });
      else log(engineEntry(`evidence strength: ${strength}`, res.result));
    },
    [run, applyView, log, notify],
  );

  const resolveConflict = useCallback(
    async (keepId: string, dropId: string) => {
      const dropped = getState().view?.evidence.find((e) => e.id === dropId);
      const res = await run("Resolve conflict", (id) => agentApi.resolveConflict(id, keepId, dropId));
      if (!res) return;
      applyView(res.view);
      log(engineEntry("conflict resolved", { keepId, dropId }));
      if (dropped) {
        dispatch({ type: "evidenceRemoved", item: dropped });
        notifyRemoved(dropped);
      }
    },
    [getState, run, applyView, dispatch, log, notifyRemoved],
  );

  const recommend = useCallback(async () => {
    const res = await run("Recommend", (id) => agentApi.recommend(id));
    if (!res) return;
    applyView(res.view);
    log(engineEntry("recommend", { shortlist: res.view.recommendation?.shortlist.length ?? 0 }));
  }, [run, applyView, log]);

  const explain = useCallback(
    async <T>(
      label: string,
      call: (sessionId: string) => Promise<{ result: T; view?: AgentStateView }>,
      toExplanation: (result: T) => Explanation,
      summary: (result: T) => string,
    ) => {
      const res = await run(label, call);
      if (!res) return;
      if (res.view) applyView(res.view);
      dispatch({ type: "explanationShown", explanation: toExplanation(res.result) });
      log(engineEntry(summary(res.result), res.result));
    },
    [run, applyView, dispatch, log],
  );

  const whyNot = useCallback(
    (localityId: string) =>
      explain(
        "Why not",
        (id) => agentApi.whyNot(id, localityId),
        (result) => ({ kind: "why_not", result }),
        (result) => `why-not ${localityId}: ${result.kind}`,
      ),
    [explain],
  );

  const compare = useCallback(
    (a: string, b: string) =>
      explain(
        "Compare",
        (id) => agentApi.compare(id, a, b),
        (result) => ({ kind: "compare", result }),
        () => `compare ${a} vs ${b}`,
      ),
    [explain],
  );

  const relax = useCallback(
    () =>
      explain(
        "Relax",
        (id) => agentApi.relax(id),
        (result) => ({ kind: "relax", result }),
        (result) => `relax: ${result.length} option${result.length === 1 ? "" : "s"}`,
      ),
    [explain],
  );

  const retryChat = useCallback(() => dispatch({ type: "chatReset" }), [dispatch]);

  /** "Continue in a new chat": the brief carries over, the conversation does not. */
  const continueInNewChat = useCallback(async () => {
    const res = await run("Continue in a new chat", (id) => agentApi.forkSession(id));
    if (res) adopt(res.sessionId, res.view, []);
  }, [run, adopt]);

  /** A copy of this session for someone else; their edits never touch this one. */
  const shareLink = useCallback(async (): Promise<string | null> => {
    const res = await run("Share", (id) => agentApi.forkSession(id));
    if (!res) return null;
    const sessionId = getState().sessionId;
    if (sessionId) track("share", { sessionId });
    return `${window.location.origin}/agent?s=${encodeURIComponent(res.sessionId)}`;
  }, [run, getState]);

  return {
    sessionId: state.sessionId,
    view: state.view,
    sessionError,
    busy,
    profileResult: state.profileResult,
    removed: state.removed,
    explanation: state.explanation,
    trace: state.trace,
    timeline: state.timeline,
    messages,
    chatStatus: state.chatStatus,
    chatError: state.chatError,
    streaming: chat.streaming,
    step: chat.step,
    hiddenIds,
    pinned,
    startSession,
    saveProfile,
    addEvidence,
    removeEvidence,
    setEvidenceStrength,
    resolveConflict,
    giveFeedback,
    unhide,
    putBack,
    recommend,
    whyNot,
    compare,
    relax,
    sendMessage: chat.sendMessage,
    resend: chat.resend,
    stop: chat.stop,
    retryChat,
    continueInNewChat,
    shareLink,
    addReceipt,
  };
}

export type AgentController = ReturnType<typeof useAgent>;
