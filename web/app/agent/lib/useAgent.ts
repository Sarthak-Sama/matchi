"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { agentApi, streamTurn, turnIdFor, type SentTurn, type StoredTurn } from "./client";
import {
  describeChatError,
  errorMessage,
  forkNotice,
  hasErrorCode,
  type ChatErrorInfo,
} from "./errors";
import { choicesFor, type QuickChoice } from "./reply";
import {
  dislikeArea,
  hideArea,
  likeArea,
  makeNameOf,
  reasonEvidence,
  withoutId,
  type FeedbackKind,
  type NameOf,
  type Reason,
} from "./evidence";
import {
  briefOf,
  forgetBrief,
  readBrief,
  readHidden,
  readPinned,
  rememberSession,
  savedSessionId,
  writeBrief,
  writeHidden,
  writePinned,
  type StoredBrief,
} from "./sessionStore";
import { track } from "./telemetry";
import { engineEntry, stepLabel, type TraceEntry } from "./trace";
import { consumeTurn, type Grounding, type TurnHandlers } from "./turnStream";
import type {
  AgentStateView,
  Comparison,
  Evidence,
  LoggedEvidence,
  Profile,
  ProfileResult,
  RelaxOption,
  ShortlistItem,
  Strength,
  WhyNot,
} from "./types";

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Frozen with this reply so older cards never inherit a later shortlist. */
  choices?: QuickChoice[];
  grounding?: Grounding;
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

/** chat: unknown until the first turn; "off" when an error says chat cannot work (no key, daily limit). */
export type ChatStatus = "unknown" | "on" | "off";

export const MAX_COMPARE = 3;

const BUSY_RETRY_MS = 1500;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function useAgent() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [view, setView] = useState<AgentStateView | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [profileResult, setProfileResult] = useState<ProfileResult | null>(null);
  const [removed, setRemoved] = useState<LoggedEvidence[]>([]);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [chatStatus, setChatStatus] = useState<ChatStatus>("unknown");
  const [chatError, setChatError] = useState<ChatErrorInfo | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [pinned, setPinned] = useState<ShortlistItem[]>([]);
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const idRef = useRef<string | null>(null);
  const viewRef = useRef<AgentStateView | null>(null);
  const seq = useRef(1);
  const lastTurn = useRef<SentTurn | null>(null);
  const started = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    setHiddenIds(readHidden(sessionId));
    setPinned(readPinned(sessionId));
  }, [sessionId]);

  const messages = useMemo(
    () => timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])),
    [timeline],
  );

  const comparing = useMemo(() => {
    const shortlist = view?.recommendation?.shortlist ?? [];
    const pinnedOffList = pinned.filter(
      (p) => !shortlist.some((s) => s.localityId === p.localityId),
    );
    return [...shortlist, ...pinnedOffList].filter((s) => pickedIds.includes(s.localityId));
  }, [view, pinned, pickedIds]);

  const toggleCompare = useCallback(
    (localityId: string) => {
      const ids = comparing.map((s) => s.localityId);
      if (ids.includes(localityId)) setPickedIds(ids.filter((id) => id !== localityId));
      else if (ids.length < MAX_COMPARE) setPickedIds([...ids, localityId]);
    },
    [comparing],
  );

  const clearCompare = useCallback(() => setPickedIds([]), []);

  const applyView = useCallback((next: AgentStateView) => {
    viewRef.current = next;
    setView(next);
    if (idRef.current) writeBrief(idRef.current, briefOf(next));
  }, []);

  const log = useCallback((entry: TraceEntry) => setTrace((t) => [...t, entry]), []);
  const notify = useCallback((text: string) => setNotices((n) => [...n.slice(-3), text]), []);
  const dismissNotice = useCallback(
    (index: number) => setNotices((n) => n.filter((_, i) => i !== index)),
    [],
  );

  const append = useCallback((build: (seq: number) => TimelineItem): number => {
    const next = seq.current++;
    setTimeline((t) => [...t, build(next)]);
    return next;
  }, []);

  const appendMessage = useCallback(
    (role: ChatMessage["role"], text: string) =>
      append((id) => ({ kind: "message", seq: id, message: { id, role, text } })),
    [append],
  );

  const addReceipt = useCallback(
    (label: string) => append((id) => ({ kind: "receipt", seq: id, label })),
    [append],
  );

  const adopt = useCallback(
    (id: string, next: AgentStateView, turns: StoredTurn[]) => {
      idRef.current = id;
      setSessionId(id);
      applyView(next);
      setRemoved([]);
      setTrace([]);
      setExplanation(null);
      setProfileResult(null);
      setChatError(null);
      setChatStatus("unknown");
      setPickedIds([]);
      const restored: TimelineItem[] = turns.map((turn, i) => {
        const message: ChatMessage = { id: seq.current, role: turn.role, text: turn.content };
        if (turn.role === "assistant" && i === turns.length - 1) message.choices = choicesFor(next);
        return { kind: "message", seq: seq.current++, message };
      });
      setTimeline(restored);
      rememberSession(id);
      log(engineEntry(turns.length > 0 ? "session resumed" : "session created", { sessionId: id }));
    },
    [applyView, log],
  );

  const forkFromBrief = useCallback(async () => {
    const oldId = idRef.current ?? savedSessionId();
    // The live view is newest; after a reload there is none, so the stored brief stands in.
    let old: StoredBrief | null = null;
    if (viewRef.current) old = briefOf(viewRef.current);
    else if (oldId) old = readBrief(oldId);
    lastTurn.current = null;
    try {
      const created = await agentApi.createSession();
      let next = created.view;
      let rejectedCount = 0;
      if (old?.profile) next = (await agentApi.putProfile(created.sessionId, old.profile)).view;
      if (old?.evidence.length) {
        // Each item keeps its own source: a text-sourced item replayed as a tap would be overweighted.
        const added = await agentApi.addEvidence(created.sessionId, old.evidence.map(withoutId));
        next = added.view;
        rejectedCount = added.results.filter((r) => !r.ok).length;
      }
      adopt(created.sessionId, next, []);
      if (oldId && oldId !== created.sessionId) forgetBrief(oldId);
      notify(forkNotice(old !== null, rejectedCount));
    } catch (err) {
      notify(errorMessage(err));
    }
  }, [adopt, notify]);

  const startSession = useCallback(async () => {
    setSessionError(null);
    setBusy(true);
    try {
      const res = await agentApi.createSession();
      adopt(res.sessionId, res.view, []);
    } catch (err) {
      setSessionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [adopt]);

  const resumeSession = useCallback(async () => {
    const saved = savedSessionId();
    if (!saved) return startSession();
    setSessionError(null);
    setBusy(true);
    let recover: (() => Promise<void>) | null = null;
    try {
      const res = await agentApi.getSession(saved);
      adopt(saved, res.view, res.turns);
    } catch (err) {
      if (hasErrorCode(err, "SESSION_NOT_FOUND")) recover = startSession;
      else if (hasErrorCode(err, "SESSION_OUTDATED")) recover = forkFromBrief;
      else setSessionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
    await recover?.();
  }, [adopt, startSession, forkFromBrief]);

  useEffect(() => {
    // Strict Mode runs effects twice in development; one session is enough.
    if (!started.current) {
      started.current = true;
      void resumeSession();
    }
    return () => abortRef.current?.abort();
  }, [resumeSession]);

  const run = useCallback(
    async <T>(label: string, fn: (id: string) => Promise<T>): Promise<T | null> => {
      const id = idRef.current;
      if (!id) {
        notify("No session yet.");
        return null;
      }
      setBusy(true);
      try {
        return await fn(id);
      } catch (err) {
        if (hasErrorCode(err, "SESSION_OUTDATED")) {
          await forkFromBrief();
          return null;
        }
        const message = errorMessage(err);
        log(engineEntry(`${label} failed: ${message}`, undefined, "bad"));
        notify(`${label} failed: ${message}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [log, notify, forkFromBrief],
  );

  const saveProfile = useCallback(
    async (profile: Profile) => {
      const res = await run("Set profile", (id) => agentApi.putProfile(id, profile));
      if (!res) return;
      applyView(res.view);
      setProfileResult(res.result);
      log(engineEntry(`profile set: ${res.result.feasibleCount} feasible areas`, res.result));
    },
    [run, applyView, log],
  );

  const addEvidence = useCallback(
    async (items: Evidence[]) => {
      const res = await run("Add evidence", (id) => agentApi.addEvidence(id, items));
      if (!res) return;
      applyView(res.view);
      res.results.forEach((r, i) => {
        const quote = items[i]?.quote ?? items[i]?.type ?? "evidence";
        if (!r.ok) {
          notify(`Not accepted (“${quote}”): ${r.error.message}`);
          log(engineEntry(`observe rejected: ${r.error.code}`, r.error, "bad"));
          return;
        }
        log(
          engineEntry(`observe ${items[i]?.type ?? ""} accepted`, r, r.surprising ? "bad" : "ok"),
        );
        if (r.surprising) {
          const conflict = r.conflictsWith ? ` (conflicts with ${r.conflictsWith})` : "";
          notify(`Surprising: “${quote}” cuts against the current picture${conflict}.`);
        }
      });
    },
    [run, applyView, log, notify],
  );

  const hide = useCallback((id: string, on: boolean) => {
    const sid = idRef.current;
    if (!sid) return;
    setHiddenIds((h) => {
      const next = on ? [...h.filter((x) => x !== id), id] : h.filter((x) => x !== id);
      writeHidden(sid, next);
      return next;
    });
  }, []);

  const showHidden = useCallback((ids: string[]) => {
    const sid = idRef.current;
    if (!sid) return;
    setHiddenIds((h) => {
      const next = h.filter((x) => !ids.includes(x));
      writeHidden(sid, next);
      return next;
    });
  }, []);

  const removeEvidence = useCallback(
    async (item: LoggedEvidence) => {
      const res = await run("Remove evidence", (id) => agentApi.removeEvidence(id, item.id));
      if (!res) return;
      applyView(res.view);
      setRemoved((r) => [...r.filter((x) => x.id !== item.id), item]);
      if (item.type === "dislike_area") hide(item.area, false);
      log(engineEntry(`evidence removed: ${item.quote ?? item.type}`, item));
    },
    [run, applyView, log, hide],
  );

  const togglePin = useCallback((item: ShortlistItem) => {
    const sid = idRef.current;
    if (!sid) return;
    setPinned((p) => {
      const next = p.some((x) => x.localityId === item.localityId)
        ? p.filter((x) => x.localityId !== item.localityId)
        : [...p, item];
      writePinned(sid, next);
      return next;
    });
  }, []);

  const giveFeedback = useCallback(
    async (item: ShortlistItem, kind: FeedbackKind, reason?: Reason) => {
      switch (kind) {
        case "pin":
          return togglePin(item);
        case "like":
          return addEvidence([likeArea(item)]);
        case "hide":
          hide(item.localityId, true);
          return addEvidence([hideArea(item)]);
        case "not_for_me":
          return addEvidence(
            reason ? [dislikeArea(item), reasonEvidence(reason)] : [dislikeArea(item)],
          );
      }
    },
    [addEvidence, hide, togglePin],
  );

  const setEvidenceStrength = useCallback(
    async (evidenceId: string, strength: Strength) => {
      const res = await run("Change strength", (id) =>
        agentApi.setEvidenceStrength(id, evidenceId, strength),
      );
      if (!res) return;
      applyView(res.view);
      if (!res.result.ok) notify(`Not changed: ${res.result.error.message}`);
      else log(engineEntry(`evidence strength: ${strength}`, res.result));
    },
    [run, applyView, log, notify],
  );

  const resolveConflict = useCallback(
    async (keepId: string, dropId: string) => {
      const dropped = viewRef.current?.evidence.find((e) => e.id === dropId);
      const res = await run("Resolve conflict", (id) =>
        agentApi.resolveConflict(id, keepId, dropId),
      );
      if (!res) return;
      applyView(res.view);
      if (dropped) setRemoved((r) => [...r.filter((x) => x.id !== dropId), dropped]);
      log(engineEntry("conflict resolved", { keepId, dropId }));
    },
    [run, applyView, log],
  );

  const putBack = useCallback(
    async (item: LoggedEvidence) => {
      setRemoved((r) => r.filter((x) => x.id !== item.id));
      const before = viewRef.current?.evidence.length ?? 0;
      await addEvidence([withoutId(item)]);
      // If the engine refused it, keep it available to try again.
      if ((viewRef.current?.evidence.length ?? 0) <= before) setRemoved((r) => [...r, item]);
    },
    [addEvidence],
  );

  const recommend = useCallback(async () => {
    const res = await run("Recommend", (id) => agentApi.recommend(id));
    if (!res) return;
    applyView(res.view);
    log(engineEntry("recommend", { shortlist: res.view.recommendation?.shortlist.length ?? 0 }));
  }, [run, applyView, log]);

  const showExplanation = useCallback(
    (explanation: Explanation, view?: AgentStateView) => {
      setExplanation(explanation);
      const shortlist = (view ?? viewRef.current)?.recommendation?.shortlist ?? [];
      const names = makeNameOf(shortlist);
      append((id) => ({ kind: "explanation", seq: id, explanation, names }));
    },
    [append],
  );

  const whyNot = useCallback(
    async (localityId: string) => {
      const res = await run("Why not", (id) => agentApi.whyNot(id, localityId));
      if (!res) return;
      if (res.view) applyView(res.view);
      showExplanation({ kind: "why_not", result: res.result }, res.view);
      log(engineEntry(`why-not ${localityId}: ${res.result.kind}`, res.result));
    },
    [run, applyView, log, showExplanation],
  );

  const compare = useCallback(
    async (a: string, b: string) => {
      const res = await run("Compare", (id) => agentApi.compare(id, a, b));
      if (!res) return;
      if (res.view) applyView(res.view);
      showExplanation({ kind: "compare", result: res.result }, res.view);
      log(engineEntry(`compare ${a} vs ${b}`, res.result));
    },
    [run, applyView, log, showExplanation],
  );

  const relax = useCallback(async () => {
    const res = await run("Relax", (id) => agentApi.relax(id));
    if (!res) return;
    if (res.view) applyView(res.view);
    showExplanation({ kind: "relax", result: res.result }, res.view);
    const count = res.result.length;
    log(engineEntry(`relax: ${count} option${count === 1 ? "" : "s"}`, res.result));
  }, [run, applyView, log, showExplanation]);

  const updateMessage = useCallback(
    (id: number, change: (message: ChatMessage) => ChatMessage) =>
      setTimeline((t) =>
        t.map((item) =>
          item.kind === "message" && item.message.id === id
            ? { ...item, message: change(item.message) }
            : item,
        ),
      ),
    [],
  );

  const streamAttempt = useCallback(
    (id: string, message: string, turnId: string, signal: AbortSignal, quietBusy: boolean) => {
      let replyId: number | null = null;
      const handlers: TurnHandlers = {
        onText(delta) {
          if (replyId === null) replyId = appendMessage("assistant", delta);
          else updateMessage(replyId, (m) => ({ ...m, text: m.text + delta }));
        },
        onToolCall: (name, input) => setStep(stepLabel(name, input)),
        onState(state) {
          applyView(state);
          setStep(stepLabel("grounding"));
        },
        onGrounding(grounding) {
          if (replyId !== null) updateMessage(replyId, (m) => ({ ...m, grounding }));
        },
        onSaveFailed: () => notify("Saving that turn failed; the next message may not see it."),
        onError(code, text) {
          const info = describeChatError(code, text);
          setChatError(info);
          if (info.disablesChat) setChatStatus("off");
        },
        onTrace: log,
        onDone(replyChars, failed) {
          const choices = choicesFor(viewRef.current);
          if (replyId !== null) updateMessage(replyId, (m) => ({ ...m, choices }));
          log(engineEntry(`assistant reply: ${replyChars} characters`));
          if (!failed) {
            setChatStatus("on");
            setChatError(null);
          }
        },
      };
      return consumeTurn(streamTurn(id, message, turnId, signal), handlers, {
        quietBusy,
        aborted: () => signal.aborted,
      });
    },
    [applyView, appendMessage, log, notify, updateMessage],
  );

  const sendMessage = useCallback(
    async (text: string, { echo = true, resend = false } = {}) => {
      const id = idRef.current;
      const message = text.trim();
      if (!id || message === "" || streaming) return;
      // A resend keeps its turn id, so a turn the server already finished is replayed, not run twice.
      const turn = turnIdFor(lastTurn.current, message, resend);
      lastTurn.current = turn;
      setStreaming(true);
      setChatError(null);
      if (echo) appendMessage("user", message);

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        let outcome = await streamAttempt(id, message, turn.turnId, controller.signal, true);
        if (outcome === "busy") {
          // The previous turn may still be finishing its save: wait a moment, once.
          await delay(BUSY_RETRY_MS);
          outcome = await streamAttempt(id, message, turn.turnId, controller.signal, false);
        }
        if (outcome === "outdated") await forkFromBrief();
      } finally {
        setStreaming(false);
        setStep(null);
        abortRef.current = null;
      }
    },
    [streaming, streamAttempt, appendMessage, forkFromBrief],
  );

  const resend = useCallback(
    () => sendMessage(lastTurn.current?.message ?? "", { echo: false, resend: true }),
    [sendMessage],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const retryChat = useCallback(() => {
    setChatStatus("unknown");
    setChatError(null);
  }, []);

  const continueInNewChat = useCallback(async () => {
    const res = await run("Continue in a new chat", (id) => agentApi.forkSession(id));
    if (res) adopt(res.sessionId, res.view, []);
  }, [run, adopt]);

  /** A copy of this session for someone else; their edits never touch this one. */
  const shareLink = useCallback(async (): Promise<string | null> => {
    const res = await run("Share", (id) => agentApi.forkSession(id));
    if (!res) return null;
    if (idRef.current) track("share", { sessionId: idRef.current });
    return `${window.location.origin}/agent?s=${encodeURIComponent(res.sessionId)}`;
  }, [run]);

  return {
    sessionId,
    view,
    sessionError,
    busy,
    notices,
    dismissNotice,
    profileResult,
    removed,
    explanation,
    trace,
    timeline,
    messages,
    chatStatus,
    chatError,
    streaming,
    step,
    startSession,
    saveProfile,
    addEvidence,
    removeEvidence,
    setEvidenceStrength,
    resolveConflict,
    hiddenIds,
    pinned,
    comparing,
    toggleCompare,
    clearCompare,
    giveFeedback,
    showHidden,
    putBack,
    recommend,
    whyNot,
    compare,
    relax,
    sendMessage,
    resend,
    stop,
    retryChat,
    continueInNewChat,
    shareLink,
    addReceipt,
  };
}

export type AgentController = ReturnType<typeof useAgent>;
