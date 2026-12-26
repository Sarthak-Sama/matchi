"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { INITIAL_AGENT_STATE, agentReducer, type AgentAction, type AgentStore } from "./agentState";
import { writeBrief } from "./storage";
import type { TraceEntry } from "./trace";
import type { AgentStateView, Profile } from "./types";
import { useCardPrefs } from "./useCardPrefs";
import { useChatTurn } from "./useChatTurn";
import { useEvidenceActions } from "./useEvidenceActions";
import { useExplanations } from "./useExplanations";
import { useHomes } from "./useHomes";
import { useSession } from "./useSession";
import type { Notify } from "./useToasts";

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
  const { dispatch } = store;
  const { hiddenIds, pinned, hide, togglePin } = useCardPrefs(state.sessionId);

  const messages = useMemo(
    () => state.timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])),
    [state.timeline],
  );

  useEffect(() => {
    if (!state.sessionId || !state.view) return;
    writeBrief(state.sessionId, {
      profile: state.view.profile ?? null,
      evidence: state.view.evidence,
    });
  }, [state.sessionId, state.view]);

  const log = useCallback(
    (entry: TraceEntry) => dispatch({ type: "traceLogged", entry }),
    [dispatch],
  );

  const applyView = useCallback(
    (view: AgentStateView) => dispatch({ type: "viewChanged", view }),
    [dispatch],
  );

  const addReceipt = useCallback(
    (label: string) => dispatch({ type: "receiptAdded", label }),
    [dispatch],
  );

  const retryChat = useCallback(() => dispatch({ type: "chatReset" }), [dispatch]);

  const session = useSession(store, notify, log);
  const chat = useChatTurn({ store, notify, forkFromBrief: session.forkFromBrief });
  const evidence = useEvidenceActions({
    store,
    run: session.run,
    applyView,
    log,
    notify,
    hide,
    togglePin,
  });
  const homes = useHomes({ store, run: session.run, log, notify });
  const { saveProfile: save } = evidence;
  // The details form only knows the neighbourhood fields. Saving it must not lose the home search.
  const saveProfile = useCallback(
    (profile: Profile) => save({ home: store.getState().view?.profile.home, ...profile }),
    [save, store],
  );
  const explanations = useExplanations({ store, run: session.run, applyView, log });

  return {
    sessionId: state.sessionId,
    view: state.view,
    sessionError: session.sessionError,
    busy: session.busy,
    profileResult: state.profileResult,
    removed: state.removed,
    explanation: state.explanation,
    trace: state.trace,
    timeline: state.timeline,
    messages,
    chatStatus: state.chatStatus,
    chatError: state.chatError,
    hiddenIds,
    pinned,
    chat,
    startSession: session.startSession,
    continueInNewChat: session.continueInNewChat,
    deleteConversation: session.deleteConversation,
    shareLink: session.shareLink,
    homes,
    homesOrderChanged: state.homesOrderChanged,
    ...evidence,
    saveProfile,
    ...explanations,
    retryChat,
    addReceipt,
  };
}

export type Agent = ReturnType<typeof useAgent>;
