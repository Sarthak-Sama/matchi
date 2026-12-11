"use client";

import { useCallback } from "react";

import type { AgentStore } from "./agentState";
import { agentApi } from "./client";
import {
  dislikeArea,
  hideArea,
  likeArea,
  reasonEvidence,
  withoutId,
  type FeedbackKind,
  type Reason,
} from "./evidence";
import { engineEntry, type TraceEntry } from "./trace";
import type {
  AgentStateView,
  Evidence,
  LoggedEvidence,
  Profile,
  ShortlistItem,
  Strength,
} from "./types";
import type { RunEngine } from "./useSession";
import type { Notify } from "./useToasts";

const REMOVED_NOTICE = "Removed from your brief.";

interface EvidenceActionDeps {
  store: AgentStore;
  run: RunEngine;
  applyView: (view: AgentStateView) => void;
  log: (entry: TraceEntry) => void;
  notify: Notify;
  hide: (id: string, on: boolean) => void;
  togglePin: (item: ShortlistItem) => void;
}

export function useEvidenceActions({
  store,
  run,
  applyView,
  log,
  notify,
  hide,
  togglePin,
}: EvidenceActionDeps) {
  const { dispatch, getState } = store;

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
        log(
          engineEntry(`observe ${items[i]?.type ?? ""} accepted`, r, r.surprising ? "bad" : "ok"),
        );
        if (r.surprising) {
          const conflict = r.conflictsWith ? ` (conflicts with ${r.conflictsWith})` : "";
          notify(`Surprising: “${quote}” cuts against the current picture${conflict}.`, {
            tone: "error",
          });
        }
      });
      return res.results.every((r) => r.ok);
    },
    [run, applyView, log, notify],
  );

  const putBack: (item: LoggedEvidence) => Promise<void> = useCallback(
    async (item) => {
      dispatch({ type: "evidenceRestored", id: item.id });
      const accepted = await addEvidence([withoutId(item)]);
      if (accepted) return;
      // The engine refused it: keep it available to try again.
      dispatch({ type: "evidenceRemoved", item });
      notify(REMOVED_NOTICE, { undo: () => void putBack(item) });
    },
    [dispatch, addEvidence, notify],
  );

  const removeEvidence = useCallback(
    async (item: LoggedEvidence) => {
      const res = await run("Remove evidence", (id) => agentApi.removeEvidence(id, item.id));
      if (!res) return;
      applyView(res.view);
      dispatch({ type: "evidenceRemoved", item });
      if (item.type === "dislike_area") hide(item.area, false);
      log(engineEntry(`evidence removed: ${item.quote ?? item.type}`, item));
      notify(REMOVED_NOTICE, { undo: () => void putBack(item) });
    },
    [run, applyView, dispatch, hide, log, notify, putBack],
  );

  const unhide = useCallback((id: string) => hide(id, false), [hide]);

  const giveFeedback = useCallback(
    async (item: ShortlistItem, kind: FeedbackKind, reason?: Reason) => {
      if (kind === "pin") togglePin(item);
      else if (kind === "like") await addEvidence([likeArea(item)]);
      else if (kind === "hide") {
        hide(item.localityId, true);
        await addEvidence([hideArea(item)]);
      } else
        await addEvidence(
          reason ? [dislikeArea(item), reasonEvidence(reason)] : [dislikeArea(item)],
        );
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
      if (!res.result.ok) notify(`Not changed: ${res.result.error.message}`);
      else log(engineEntry(`evidence strength: ${strength}`, res.result));
    },
    [run, applyView, log, notify],
  );

  const resolveConflict = useCallback(
    async (keepId: string, dropId: string) => {
      const dropped = getState().view?.evidence.find((e) => e.id === dropId);
      const res = await run("Resolve conflict", (id) =>
        agentApi.resolveConflict(id, keepId, dropId),
      );
      if (!res) return;
      applyView(res.view);
      log(engineEntry("conflict resolved", { keepId, dropId }));
      if (dropped) {
        dispatch({ type: "evidenceRemoved", item: dropped });
        notify(REMOVED_NOTICE, { undo: () => void putBack(dropped) });
      }
    },
    [getState, run, applyView, dispatch, log, notify, putBack],
  );

  const recommend = useCallback(async () => {
    const res = await run("Recommend", (id) => agentApi.recommend(id));
    if (!res) return;
    applyView(res.view);
    log(engineEntry("recommend", { shortlist: res.view.recommendation?.shortlist.length ?? 0 }));
  }, [run, applyView, log]);

  return {
    saveProfile,
    addEvidence,
    putBack,
    removeEvidence,
    unhide,
    giveFeedback,
    setEvidenceStrength,
    resolveConflict,
    recommend,
  };
}

export type SaveProfile = ReturnType<typeof useEvidenceActions>["saveProfile"];
