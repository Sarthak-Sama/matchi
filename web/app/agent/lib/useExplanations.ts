"use client";

import { useCallback } from "react";

import type { AgentStore, Explanation } from "./agentState";
import { agentApi } from "./client";
import { engineEntry, type TraceEntry } from "./trace";
import type { AgentStateView } from "./types";
import type { RunEngine } from "./useSession";

interface ExplanationDeps {
  store: AgentStore;
  run: RunEngine;
  applyView: (view: AgentStateView) => void;
  log: (entry: TraceEntry) => void;
}

export function useExplanations({ store, run, applyView, log }: ExplanationDeps) {
  const { dispatch } = store;

  const explain = useCallback(
    async <R extends { result: unknown; view?: AgentStateView }>(
      label: string,
      call: (sessionId: string) => Promise<R>,
      toExplanation: (answer: R) => Explanation,
      summary: (result: R["result"]) => string,
    ) => {
      const res = await run(label, call);
      if (!res) return;
      if (res.view) applyView(res.view);
      dispatch({ type: "explanationShown", explanation: toExplanation(res) });
      log(engineEntry(summary(res.result), res.result));
    },
    [run, applyView, dispatch, log],
  );

  const whyNot = useCallback(
    (localityId: string) =>
      explain(
        "Why not",
        (id) => agentApi.whyNot(id, localityId),
        ({ result, name }) => ({ kind: "why_not", result, name }),
        (result) => `why-not ${localityId}: ${result.kind}`,
      ),
    [explain],
  );

  const compare = useCallback(
    (a: string, b: string) =>
      explain(
        "Compare",
        (id) => agentApi.compare(id, a, b),
        ({ result }) => ({ kind: "compare", result }),
        () => `compare ${a} vs ${b}`,
      ),
    [explain],
  );

  const relax = useCallback(
    () =>
      explain(
        "Relax",
        (id) => agentApi.relax(id),
        ({ result }) => ({ kind: "relax", result }),
        (result) => `relax: ${result.length} option${result.length === 1 ? "" : "s"}`,
      ),
    [explain],
  );

  return { whyNot, compare, relax };
}
