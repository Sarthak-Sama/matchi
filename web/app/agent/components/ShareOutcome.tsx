"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { TOOK_NONE, type SessionOutcomeView } from "@tokyo/shared";
import { agentApi } from "../lib/client";
import { finalPickFor } from "../lib/derive";
import type { LoggedEvidence, ShortlistItem } from "../lib/types";
import { btn, linkBtn } from "./ui";

export interface SharedOutcome {
  consent: boolean;
  failed: boolean;
  tookOneOf: SessionOutcomeView["tookOneOf"];
  setConsent: (consent: boolean) => void;
  // A home's id, "none", or null to never be asked again.
  answerTook: (took: string | null) => void;
}

/**
 * Keeps what the person agreed to share up to date. Every screen of homes is sent as it appears, so
 * that a choice can be told apart from what it was chosen over.
 */
export function useSharedOutcome({
  sessionId,
  busy,
  evidence,
  shortlist,
  pinned,
  shownHomes,
}: {
  sessionId: string | null;
  busy: boolean;
  evidence: readonly LoggedEvidence[];
  shortlist: readonly ShortlistItem[];
  pinned: readonly ShortlistItem[];
  // Null while no homes are on screen.
  shownHomes: readonly string[] | null;
}): SharedOutcome {
  const [consent, setConsentState] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tookOneOf, setTookOneOf] = useState<SessionOutcomeView["tookOneOf"]>(null);
  const lastSent = useRef("");
  const lastSentConsent = useRef(false);
  const touched = useRef(false);
  // One request at a time, so taking consent back is never overtaken by an earlier save.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    setConsentState(false);
    setFailed(false);
    setTookOneOf(null);
    lastSent.current = "";
    lastSentConsent.current = false;
    touched.current = false;
    if (!sessionId) return;
    let active = true;
    agentApi.outcome(sessionId).then(
      (view) => {
        if (!active || touched.current) return;
        setConsentState(view.stored);
        lastSentConsent.current = view.stored;
        setTookOneOf(view.tookOneOf);
      },
      // Without it the box is as it was before anyone ticked it.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [sessionId]);

  const finalPick = finalPickFor(evidence, pinned);
  const shownIds = shownHomes?.join(",") ?? "";
  const stateKey = [
    consent,
    evidence.map((e) => e.id).join(","),
    shortlist.map((s) => s.localityId).join(","),
    finalPick ?? "",
    shownIds,
  ].join("|");

  const send = useCallback((work: () => Promise<unknown>) => {
    queue.current = queue.current.then(work).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }, []);

  useEffect(() => {
    if (!sessionId || busy || lastSent.current === stateKey) return;
    if (!consent && !lastSentConsent.current) return;
    lastSent.current = stateKey;
    lastSentConsent.current = consent;
    const shown = consent && shownIds !== "" ? shownIds.split(",") : undefined;
    send(() => agentApi.putOutcome(sessionId, { consent, finalPick, shown }));
  }, [sessionId, consent, stateKey, finalPick, shownIds, busy, send]);

  const setConsent = useCallback((next: boolean) => {
    touched.current = true;
    setConsentState(next);
    if (!next) setTookOneOf(null);
  }, []);

  const answerTook = useCallback(
    (took: string | null) => {
      if (!sessionId) return;
      setTookOneOf(null);
      send(() => agentApi.putOutcome(sessionId, { consent: true, took }));
    },
    [sessionId, send],
  );

  return { consent, failed, tookOneOf, setConsent, answerTook };
}

export function TookOneOfThese({ outcome }: { outcome: SharedOutcome }) {
  const { tookOneOf, answerTook } = outcome;
  if (!tookOneOf || tookOneOf.length === 0) return null;
  return (
    <section aria-label="Did you take one of these?" className="mb-6 border-b border-line pb-5">
      <h3 className="text-base font-semibold">Did you take one of these?</h3>
      <ul className="mt-3 flex flex-wrap gap-2">
        {tookOneOf.map(({ id, name }) => (
          <li key={id}>
            <button className={btn} onClick={() => answerTook(id)}>
              {name}
            </button>
          </li>
        ))}
        <li>
          <button className={btn} onClick={() => answerTook(TOOK_NONE)}>
            None of these
          </button>
        </li>
      </ul>
      <button className={`${linkBtn} mt-2 min-h-11`} onClick={() => answerTook(null)}>
        Don’t ask again
      </button>
    </section>
  );
}

export function ShareOutcome({ outcome }: { outcome: SharedOutcome }) {
  return (
    <div className="mt-6 border-t border-line pt-4 text-xs text-ink-muted">
      <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-moss"
          checked={outcome.consent}
          onChange={(e) => outcome.setConsent(e.target.checked)}
        />
        <span>
          Help improve recommendations: keep my limits, the stations I travel to, my answers and the
          area I pick. For homes, keep which ones I was shown, with figures such as rent and size,
          and which I liked, turned down or took. My messages, my own words and the homes’ names,
          addresses and links are never kept here. Untick to delete it.
        </span>
      </label>
      {outcome.failed && (
        <p role="status" className="mt-1 text-ink">
          Could not save that choice just now.
        </p>
      )}
    </div>
  );
}
