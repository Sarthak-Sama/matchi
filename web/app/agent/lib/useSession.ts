"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { saveBegun } from "../../../lib/account";
import { accountsOn, ApiClientError } from "../../../lib/api";
import { useAccount } from "../components/account/AccountProvider";
import type { AgentStore } from "./agentState";
import { agentApi, type StoredTurn } from "./client";
import { OUTDATED_NOTICE, messageOf } from "./errors";
import { withoutId } from "./evidence";
import {
  forgetBrief,
  forgetSession,
  markBegun,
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

const GONE_NOTICE = "That conversation is no longer available, so I started a new one.";

const ELSEWHERE_NOTICE =
  "I couldn’t open that conversation, so I started a new one. If it is saved in an account, sign in to that account to open it.";

function storedBrief(sessionId: string | null): StoredBrief | null {
  return sessionId ? readBrief(sessionId) : null;
}

function forkNotice(old: StoredBrief | null, rejected: number): string {
  if (!old) return LOST_NOTICE;
  if (rejected === 0) return OUTDATED_NOTICE;
  return `${OUTDATED_NOTICE} ${rejected} item${rejected === 1 ? "" : "s"} could not be carried over.`;
}

interface CarriedSession {
  sessionId: string;
  view: AgentStateView;
  rejected: number;
}

async function createSessionCarrying(old: StoredBrief | null): Promise<CarriedSession> {
  const created = await agentApi.createSession();
  let view = created.view;
  let rejected = 0;
  if (old?.profile) view = (await agentApi.putProfile(created.sessionId, old.profile)).view;
  if (old?.evidence.length) {
    // Each item keeps its own source: a text-sourced item replayed as a tap would be overweighted.
    const added = await agentApi.addEvidence(created.sessionId, old.evidence.map(withoutId));
    view = added.view;
    rejected = added.results.filter((r) => !r.ok).length;
  }
  return { sessionId: created.sessionId, view, rejected };
}

function isApiError(err: unknown, code: string): boolean {
  return err instanceof ApiClientError && err.code === code;
}

interface BootstrapDeps {
  store: AgentStore;
  notify: Notify;
  setBusy: (busy: boolean) => void;
  setSessionError: (message: string | null) => void;
}

function useSessionBootstrap({ store, notify, setBusy, setSessionError }: BootstrapDeps) {
  const { dispatch, getState } = store;
  const started = useRef(false);
  const signedIn = useAccount().status === "signed_in";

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

  const adoptNew = useCallback(
    (sessionId: string, view: AgentStateView) => {
      adopt(sessionId, view, []);
      markBegun(sessionId);
      if (signedIn) void saveBegun();
    },
    [adopt, signedIn],
  );

  const forkFromBrief = useCallback(async () => {
    const { sessionId, view } = getState();
    const oldId = sessionId ?? savedSessionId();
    const old = view
      ? { profile: view.profile ?? null, evidence: view.evidence }
      : storedBrief(oldId);
    try {
      const carried = await createSessionCarrying(old);
      adoptNew(carried.sessionId, carried.view);
      if (oldId && oldId !== carried.sessionId) forgetBrief(oldId);
      notify(forkNotice(old, carried.rejected));
    } catch (err) {
      notify(messageOf(err));
    }
  }, [getState, adoptNew, notify]);

  const startSession = useCallback(async () => {
    setSessionError(null);
    setBusy(true);
    try {
      const res = await agentApi.createSession();
      adoptNew(res.sessionId, res.view);
    } catch (err) {
      setSessionError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }, [adoptNew, setBusy, setSessionError]);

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
      gone = isApiError(err, "SESSION_NOT_FOUND");
      outdated = isApiError(err, "SESSION_OUTDATED");
      if (!gone && !outdated) setSessionError(messageOf(err));
    } finally {
      setBusy(false);
    }
    if (gone) {
      forgetSession(saved);
      notify(accountsOn() ? ELSEWHERE_NOTICE : GONE_NOTICE);
      await startSession();
    }
    if (outdated) await forkFromBrief();
  }, [adopt, startSession, forkFromBrief, notify, setBusy, setSessionError]);

  useEffect(() => {
    // Strict Mode runs effects twice in development; one session is enough.
    if (started.current) return;
    started.current = true;
    void resumeSession();
  }, [resumeSession]);

  return { adoptNew, forkFromBrief, startSession };
}

export function useSession(store: AgentStore, notify: Notify, log: (entry: TraceEntry) => void) {
  const { getState } = store;
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { adoptNew, forkFromBrief, startSession } = useSessionBootstrap({
    store,
    notify,
    setBusy,
    setSessionError,
  });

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
        if (isApiError(err, "SESSION_OUTDATED")) {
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
    if (res) adoptNew(res.sessionId, res.view);
  }, [run, adoptNew]);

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
