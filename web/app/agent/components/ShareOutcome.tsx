"use client";
import { useEffect, useRef, useState } from "react";
import { agentApi } from "../lib/client";
import { finalPickFor } from "../lib/derive";
import type { LoggedEvidence, ShortlistItem } from "../lib/types";

export function ShareOutcome({
  sessionId,
  busy,
  evidence,
  shortlist,
  pinned,
}: {
  sessionId: string | null;
  busy: boolean;
  evidence: readonly LoggedEvidence[];
  shortlist: readonly ShortlistItem[];
  pinned: readonly ShortlistItem[];
}) {
  const [consent, setConsent] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastSent = useRef("");
  const lastSentConsent = useRef(false);

  const finalPick = finalPickFor(evidence, pinned);
  const evidenceIds = evidence.map((e) => e.id).join(",");
  const shortlistIds = shortlist.map((s) => s.localityId).join(",");
  // The server snapshots the session on every save, so a changed shortlist is sent again too.
  const stateKey = `${consent}|${evidenceIds}|${shortlistIds}|${finalPick ?? ""}`;

  useEffect(() => {
    if (!sessionId || busy || lastSent.current === stateKey) return;
    if (!consent && !lastSentConsent.current) return;
    lastSent.current = stateKey;
    lastSentConsent.current = consent;
    agentApi.putOutcome(sessionId, consent, finalPick).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }, [sessionId, consent, stateKey, finalPick, busy]);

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
          Help improve recommendations: keep my limits, answers and the area I pick. My chat
          messages are never kept. Untick to delete it.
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
