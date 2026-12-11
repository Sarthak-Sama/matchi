"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiClientError } from "../../../lib/api";
import type { AgentStore } from "./agentState";
import { agentApi, type StoredTurn } from "./client";
import { OUTDATED_NOTICE, messageOf } from "./errors";
import { withoutId } from "./evidence";
import {
  forgetBrief,
  forgetSession,
  readBrief,
  rememberSession,
  savedSessionId,
  type StoredBrief,
} from "./storage";
import { track } from "./telemetry";
import { engineEntry, type TraceEntry } from "./trace";
import type { AgentStateView } from "./types";
import type { Notify } from "./useToasts";

export type RunEngine = <T>(
  label: string,
  fn: (sessionId: string) => Promise<T>,
) => Promise<T | null>;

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

export function useSession(store: AgentStore, notify: Notify, log: (entry: TraceEntry) => void) {
  const { dispatch, getState } = store;
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const adopt = useCallback(
    (sessionId: string, view: AgentStateView, turns: StoredTurn[]) => {
      const summary = turns.length > 0 ? "session resumed" : "session created";
      dispatch({
        type: "adopted",
        sessionId,
        view,
        turns,
        trace: engineEntry(summary, { sessionId }),
      });
      rememberSession(sessionId);
    },
    [dispatch],
  );

  const forkFromBrief = useCallback(async () => {
    const { sessionId, view } = getState();
    const oldId = sessionId ?? savedSessionId();
    const old = view
      ? { profile: view.profile ?? null, evidence: view.evidence }
      : storedBrief(oldId);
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
      notify(messageOf(err));
    }
  }, [getState, adopt, notify]);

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

  const run: RunEngine = useCallback(
    async (label, fn) => {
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

  const continueInNewChat = useCallback(async () => {
    const res = await run("Continue in a new chat", (id) => agentApi.forkSession(id));
    if (res) adopt(res.sessionId, res.view, []);
  }, [run, adopt]);

  /** A failed delete keeps the session; the caller starts over only when this returns true. */
  const deleteConversation = useCallback(async (): Promise<boolean> => {
    const deleted = await run("Delete conversation", async (id) => {
      await agentApi.deleteSession(id);
      return id;
    });
    if (!deleted) return false;
    forgetSession(deleted);
    return true;
  }, [run]);

  const shareLink = useCallback(async (): Promise<string | null> => {
    const res = await run("Share", (id) => agentApi.forkSession(id));
    if (!res) return null;
    const sessionId = getState().sessionId;
    if (sessionId) track("share", { sessionId });
    return `${window.location.origin}/agent?s=${encodeURIComponent(res.sessionId)}`;
  }, [run, getState]);

  return {
    sessionError,
    busy,
    run,
    forkFromBrief,
    startSession,
    continueInNewChat,
    deleteConversation,
    shareLink,
  };
}
