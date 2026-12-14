"use client";
import { useEffect, useMemo } from "react";
import { confidenceMeter, hasBrief } from "../lib/derive";
import type { AgentStateView, Profile, Recommendation, ShortlistItem } from "../lib/types";
import { useCompare } from "../lib/useCompare";
import { ConfidenceMeter } from "./ConfidenceMeter";
import { DataSources } from "./DataSources";
import { ShareOutcome } from "./ShareOutcome";
import { ShortlistBody, type ShortlistActions } from "./ShortlistBody";

const NO_ITEMS: ShortlistItem[] = [];

function useCompareRetention(
  shortlist: ShortlistItem[],
  pinned: ShortlistItem[],
  sessionId: string | null,
) {
  const { retain, clear } = useCompare();
  const shownIds = useMemo(
    () => [...shortlist, ...pinned].map((s) => s.localityId),
    [shortlist, pinned],
  );
  useEffect(() => retain(shownIds), [shownIds, retain]);
  useEffect(() => clear(), [sessionId, clear]);
}

function ShortlistStatus({
  rec,
  profile,
  engineBusy,
  summary,
}: {
  rec: Recommendation | null | undefined;
  profile: Profile | undefined;
  engineBusy: boolean;
  summary: string;
}) {
  const ready = hasBrief(profile);
  const meter = rec ? confidenceMeter(rec) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-bold tracking-editorial">Your shortlist</h2>
        {ready && rec && (
          <p className="tnum text-xs text-ink-muted">{rec.feasibleCount} areas fit</p>
        )}
      </div>
      {/* Always mounted so screen readers announce it when it fills; it is also what sighted readers see. */}
      <p aria-live="polite" className="text-xs text-ink-muted empty:hidden">
        {summary}
      </p>
      {ready && meter && <ConfidenceMeter steps={meter.steps} caption={meter.caption} />}
      {ready && !profile?.anchors.length && (
        <p className="mt-3 text-xs text-ink-muted">Ranked without a commute yet.</p>
      )}
      {engineBusy && rec && (
        <div
          role="status"
          aria-label="Updating your shortlist"
          className="skeleton mt-3 h-0.5 w-full"
        />
      )}
    </>
  );
}

function ShortlistSkeleton() {
  return (
    <div className="mt-6 space-y-3" role="status" aria-label="Loading shortlist">
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton h-40" />
      ))}
    </div>
  );
}

export function ShortlistPane({
  view,
  sessionId,
  pinned,
  hiddenIds,
  engineBusy,
  streaming,
  actions,
  onDetails,
  onArea,
  deltas,
  summary,
}: {
  view: AgentStateView | null;
  sessionId: string | null;
  pinned: ShortlistItem[];
  hiddenIds: string[];
  engineBusy: boolean;
  streaming: boolean;
  actions: ShortlistActions;
  onDetails: () => void;
  onArea: (id: string) => void;
  deltas: Record<string, number | "New">;
  summary: string;
}) {
  const rec = view?.recommendation;
  const profile = view?.profile;
  const ready = hasBrief(profile);
  const shortlist = rec?.shortlist ?? NO_ITEMS;
  useCompareRetention(shortlist, pinned, sessionId);

  return (
    <div
      className={`transition-opacity motion-reduce:transition-none ${streaming ? "opacity-60" : ""}`}
      aria-busy={streaming}
    >
      <ShortlistStatus rec={rec} profile={profile} engineBusy={engineBusy} summary={summary} />
      {sessionId && (
        <ShortlistBody
          view={view}
          sessionId={sessionId}
          pinned={pinned}
          hiddenIds={hiddenIds}
          engineBusy={engineBusy}
          disabled={engineBusy || streaming}
          actions={actions}
          deltas={deltas}
          onDetails={onDetails}
          onArea={onArea}
        />
      )}
      {!sessionId && <ShortlistSkeleton />}
      {ready && rec && (
        <ShareOutcome
          key={sessionId}
          sessionId={sessionId}
          busy={engineBusy}
          evidence={view?.evidence ?? []}
          shortlist={shortlist}
          pinned={pinned}
        />
      )}
      <DataSources />
    </div>
  );
}
