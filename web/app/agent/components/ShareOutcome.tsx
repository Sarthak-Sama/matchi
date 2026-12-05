"use client";
import { useEffect, useRef, useState } from "react";
import { agentApi } from "../lib/client";
import type { AgentController } from "../lib/useAgent";

/**
 * R15: one opt-in, off by default. While ticked, the structured outcome of this
 * session (your limits, your answers, the shortlist and the area you pinned or
 * liked last) is kept to improve the recommendations; never the chat. Untick to
 * have it deleted.
 */
export function ShareOutcome({ agent }: { agent: AgentController }) {
  const sessionId = agent.sessionId;
  const [consent, setConsent] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastSent = useRef("");

  // A new session starts unticked.
  useEffect(() => {
    setConsent(false);
    setFailed(false);
    lastSent.current = "";
  }, [sessionId]);

  const evidence = agent.view?.evidence ?? [];
  const liked = [...evidence].reverse().find((e) => e.type === "like_area");
  const pin = agent.pinned[agent.pinned.length - 1]?.localityId;
  const finalPick = pin ?? (liked && liked.type === "like_area" ? liked.area : undefined);
  const shortlistKey = (agent.view?.recommendation?.shortlist ?? []).map((s) => s.localityId).join(",");
  const stateKey = `${consent}|${evidence.map((e) => e.id).join(",")}|${shortlistKey}|${finalPick ?? ""}`;

  useEffect(() => {
    if (!sessionId || agent.busy || lastSent.current === stateKey) return;
    if (!consent && !lastSent.current.startsWith("true")) return; // not opted in (or already withdrawn): nothing to send
    lastSent.current = stateKey;
    agentApi.putOutcome(sessionId, consent, finalPick).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }, [sessionId, consent, stateKey, finalPick, agent.busy]);

  return (
    <div className="mt-6 border-t border-line pt-4 text-xs text-ink-muted">
      <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-moss"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>
          Help improve recommendations: keep my limits, answers and the area I pick. My chat messages
          are never kept. Untick to delete it.
        </span>
      </label>
      {failed && (
        <p role="status" className="mt-1 text-ink">
          Could not save that choice just now.
        </p>
      )}
    </div>
  );
}
